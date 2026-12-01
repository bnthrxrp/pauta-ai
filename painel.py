#!/usr/bin/env python3
"""painel.py: monta os dados da Pauta Aí, o painel de agendamento e cuida dos segredos do Worker, direto do seu Terminal.

  python3 painel.py dados                     monta worker/public/dados.json e worker/public/m/ a partir de painel.json e conteudo/
  python3 painel.py deploy                    roda "dados" e publica o Worker (npx wrangler deploy)
  python3 painel.py segredos                  gera TOKEN_API e CHAVE_COFRE e envia ao Worker (o token fica em .painel-token, fora do git)
  python3 painel.py acesso                    define login e senha do painel (a senha nao aparece na tela)
  python3 painel.py app <rede>                cadastra o app do instagram, youtube ou tiktok
  python3 painel.py buffer <perfil>           guarda a chave do Buffer do perfil no Worker e liga os canais no painel
  python3 painel.py buffer <perfil> --canais  so busca de novo os canais (depois de ligar mais uma rede no Buffer)
  python3 painel.py buffer <perfil> --teste   ensaio sem publicar: manda um video como rascunho a cada canal e apaga em seguida
  python3 painel.py puxa                      baixa o estado marcado no painel (aprovacao, redes, links, dia e hora) para estado.json

Segredos nunca passam por arquivo do projeto nem por chat: vao do Terminal direto para "wrangler secret bulk",
por um arquivo temporario com permissao 600 que e apagado logo em seguida.

Estrutura do conteudo (veja exemplo/):
  painel.json                        {"site": "...", "perfis": [{"slug", "nome", "cor", "arroba"}]}
  conteudo/<slug>/perfil.jpg         foto do perfil (opcional)
  conteudo/<slug>/<post>/post.json   titulo, data, hora, redes, legenda, hashtags, fixado, longo, titulo_video
  conteudo/<slug>/<post>/video.mp4   o video (opcional: sem ele o post aparece no estoque como "sem video")
  conteudo/<slug>/<post>/capa.png    a capa (ou capa.jpg)
"""
import base64, datetime as dt, getpass, hashlib, json, os, re, secrets, shutil, subprocess, sys, tempfile, time
import urllib.error, urllib.parse, urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
WORKER = RAIZ / 'worker'
CONTEUDO = RAIZ / 'conteudo'
REDES = ('tiktok', 'reels', 'shorts', 'youtube')
PARTE = 20 * 1024 * 1024          # arquivo estatico do Workers tem teto de 25 MiB: video maior vai em partes de 20 MiB, que o Worker junta
UA = 'pauta-ai/1.0'


def config():
    f = RAIZ / 'painel.json'
    if not f.exists(): sys.exit('Falta painel.json na raiz. Copie exemplo/painel.json e ajuste.')
    c = json.loads(f.read_text())
    for p in c.get('perfis', []):
        if not re.fullmatch(r'[a-z0-9]{2,30}', p.get('slug', '')): sys.exit(f'slug invalido em painel.json: {p.get("slug")!r} (use de 2 a 30 letras minusculas ou numeros)')
    return c


def site():
    s = config().get('site', '').rstrip('/')
    if not s.startswith('https://'): sys.exit('Defina "site" em painel.json (ex.: https://painel.seudominio.com).')
    return s


def token():
    t = os.environ.get('PAINEL_TOKEN') or ((RAIZ / '.painel-token').read_text().strip() if (RAIZ / '.painel-token').exists() else '')
    if not t: sys.exit('Falta o token da API. Rode "python3 painel.py segredos" ou defina PAINEL_TOKEN.')
    return t


def envia_segredos(seg):
    """manda segredos ao Worker sem deixar rastro: arquivo temporario 600, apagado em seguida"""
    fd, arq = tempfile.mkstemp(suffix='.json'); os.chmod(arq, 0o600)
    try:
        with os.fdopen(fd, 'w') as f: json.dump(seg, f)
        r = subprocess.run(['npx', 'wrangler', 'secret', 'bulk', arq], cwd=WORKER, capture_output=True, text=True)
    finally: os.unlink(arq)
    if r.returncode: sys.exit('O Cloudflare nao aceitou. Nada foi alterado.\n' + (r.stdout + r.stderr)[-400:])


def area_de_transferencia():
    for cmd in (['pbpaste'], ['wl-paste', '-n'], ['xclip', '-selection', 'clipboard', '-o']):
        if shutil.which(cmd[0]):
            r = subprocess.run(cmd, capture_output=True, text=True)
            if r.returncode == 0: return r.stdout
    return ''


def limpa_area_de_transferencia():
    if shutil.which('pbcopy'): subprocess.run(['pbcopy'], input='', text=True)


def pede(rotulo, minimo=8):
    """le um valor secreto sem mostrar. Enter vazio le da area de transferencia"""
    while True:
        v = getpass.getpass(f'{rotulo}: cole e aperte Enter (ou copie no site e aperte Enter): ')
        if not v.strip(): v = area_de_transferencia()
        v = re.sub(r'\x1b\[20[01]~', '', v); v = re.sub(r'\s+', '', v)
        if len(v) >= minimo: print(f'  recebido: {len(v)} caracteres, comeca com {v[:2]} e termina com {v[-2:]}'); return v
        print(f'  veio so {len(v)} caractere(s). Copie de novo o valor inteiro.')


# ---------------------------------------------------------------- dados
def duracao(video):
    if not shutil.which('ffprobe'): return None
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(video)], capture_output=True, text=True)
    try: return round(float(r.stdout.strip()), 1)
    except ValueError: return None


def miniatura(origem, destino, caixa):
    try:
        from PIL import Image
        im = Image.open(origem).convert('RGB'); im.thumbnail(caixa); im.save(destino, quality=82); return True
    except ImportError:
        if origem.suffix.lower() in ('.jpg', '.jpeg'): shutil.copy2(origem, destino); return True
        print(f'  aviso: instale Pillow (pip install pillow) para gerar a miniatura de {origem}'); return False


def copia_se_mudou(origem, destino):
    if not destino.exists() or destino.stat().st_mtime < origem.stat().st_mtime or destino.stat().st_size != origem.stat().st_size: shutil.copy2(origem, destino)


def dados():
    c = config(); M = WORKER / 'public' / 'm'; M.mkdir(parents=True, exist_ok=True); usados = set(); posts = []; estoque = {}; fotos = set()
    for pf in c['perfis']:
        slug = pf['slug']; pasta = CONTEUDO / slug; estoque[slug] = []
        foto = next((pasta / n for n in ('perfil.jpg', 'perfil.png') if (pasta / n).exists()), None)
        if foto and miniatura(foto, M / f'perfil-{slug}.jpg', (256, 256)): usados.add(f'perfil-{slug}.jpg'); fotos.add(slug)
        for n, d in enumerate(sorted(x for x in pasta.iterdir() if x.is_dir() and (x / 'post.json').exists()) if pasta.exists() else [], 1):
            P = json.loads((d / 'post.json').read_text()); id = f"{slug}-{re.sub(r'[^a-z0-9-]', '-', d.name.lower()).strip('-')}"
            video = d / 'video.mp4'; capa = next((d / q for q in ('capa.png', 'capa.jpg', 'capa.jpeg') if (d / q).exists()), None); longo = bool(P.get('longo'))
            redes = [r for r in P.get('redes', ['youtube'] if longo else ['tiktok', 'reels', 'shorts']) if r in REDES]
            if not (video.exists() and P.get('data') and P.get('hora')):
                estoque[slug].append(dict(n=n, id=id, situacao='sem_video' if not video.exists() else 'pendente')); continue
            if capa:
                if miniatura(capa, M / f'{id}.jpg', (640, 640) if longo else (480, 854)): usados.add(f'{id}.jpg')
                shutil.copy2(capa, M / f'{id}.png'); usados.add(f'{id}.png')
            tam = video.stat().st_size; partes = None
            if tam <= 24 * 1024 * 1024:
                copia_se_mudou(video, M / f'{id}.mp4'); usados.add(f'{id}.mp4')
            else:
                partes = [min(PARTE, tam - i) for i in range(0, tam, PARTE)]; nomes = [f'{id}.parte{k}' for k in range(len(partes))]; usados |= set(nomes)
                if any(not (M / q).exists() or (M / q).stat().st_mtime < video.stat().st_mtime or (M / q).stat().st_size != z for q, z in zip(nomes, partes)):
                    with open(video, 'rb') as f:
                        for q, z in zip(nomes, partes): (M / q).write_bytes(f.read(z))
            posts.append(dict(id=id, slug=slug, n=n, titulo=P.get('titulo', d.name), data=P['data'], hora=P['hora'], redes=redes, longo=longo, video=True, partes=partes,
                              legenda=P.get('legenda', ''), hashtags=P.get('hashtags', ''), fixado=P.get('fixado', ''), titulo_video=P.get('titulo_video', '') if longo else '',
                              dur=P.get('dur') or duracao(video)))
            estoque[slug].append(dict(n=n, id=id, situacao='calendario'))
    for f in M.iterdir():
        if f.name not in usados: f.unlink()
    perfis = [dict(slug=p['slug'], nome=p['nome'], cor=p.get('cor', '#888888'), arroba=p.get('arroba', ''), foto=p['slug'] in fotos) for p in c['perfis']]
    out = dict(gerado=dt.datetime.now().strftime('%Y-%m-%d %H:%M'), perfis=perfis, posts=posts, estoque=estoque)
    (WORKER / 'public' / 'dados.json').write_text(json.dumps(out, ensure_ascii=False))
    mb = sum(f.stat().st_size for f in M.iterdir()) / 1e6
    print(f'{len(posts)} posts no calendario, {sum(len(v) for v in estoque.values()) - len(posts)} no estoque sem data ou sem video, {mb:.0f} MB em worker/public/m/')


# ---------------------------------------------------------------- segredos e acesso
def segredos():
    tok = secrets.token_urlsafe(32)
    envia_segredos({'TOKEN_API': tok, 'CHAVE_COFRE': secrets.token_urlsafe(48)})
    f = RAIZ / '.painel-token'; f.write_text(tok + '\n'); os.chmod(f, 0o600)
    print('Pronto. TOKEN_API e CHAVE_COFRE enviados ao Worker; o token ficou em .painel-token (fora do git).')
    print('Atencao: trocar CHAVE_COFRE invalida os tokens das contas ja ligadas; sera preciso ligar de novo.')


def acesso():
    """troca login e senha. Tambem troca CHAVE_SESSAO, o que derruba qualquer sessao aberta (e os links de video assinados ainda nao usados)"""
    login = input('Login: ').strip()
    if not re.fullmatch(r'[A-Za-z0-9._-]{3,40}', login): sys.exit('O login precisa ter de 3 a 40 letras, numeros, ponto, hifen ou sublinhado.')
    s1 = getpass.getpass('Senha (nao aparece na tela): '); s2 = getpass.getpass('Repita a senha: ')
    if s1 != s2: sys.exit('As duas senhas nao sao iguais. Nada foi alterado.')
    if len(s1) < 12: sys.exit('Use pelo menos 12 caracteres. Nada foi alterado.')
    sal = secrets.token_bytes(16); h = hashlib.pbkdf2_hmac('sha256', s1.encode(), sal, 100000)
    envia_segredos({'USUARIO': login, 'SENHA_HASH': f'pbkdf2$100000${base64.b64encode(sal).decode()}${base64.b64encode(h).decode()}', 'CHAVE_SESSAO': secrets.token_urlsafe(48)})
    print(f'Pronto. Entre com o login {login} e a senha nova. Sessoes antigas foram encerradas.')


APPS = {  # rede: (segredos no Worker, o que o site da rede chama de cada um, onde criar o app)
    'instagram': (('IG_APP_ID', 'IG_APP_SECRET'), ('Endereco de login', 'Chave secreta do app'), 'developers.facebook.com, caso de uso "Instagram API", aba "API setup with Unified login"'),
    'youtube': (('YT_CLIENT_ID', 'YT_CLIENT_SECRET'), ('ID do cliente OAuth', 'Chave secreta do cliente'), 'console.cloud.google.com, YouTube Data API v3 e um cliente OAuth do tipo aplicativo da Web'),
    'tiktok': (('TT_CLIENT_KEY', 'TT_CLIENT_SECRET'), ('Client key', 'Client secret'), 'developers.tiktok.com, app com Login Kit e Content Posting API'),
}


def app(rede):
    if rede not in APPS: sys.exit('Use: python3 painel.py app instagram | youtube | tiktok')
    S = site(); (k1, k2), (r1, r2), onde = APPS[rede]
    print(f'App do {rede}. Onde criar: {onde}.\nEndereco de retorno (redirect URI) para registrar no app: {S}/oauth/{rede}\n')
    if rede == 'instagram':                       # login unificado da Meta: o endereco de login traz o ID do app e o da configuracao
        while True:
            u = pede('Endereco de login ("Login URL" da aba de login unificado)')
            q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query); cid, cfg, volta = (q.get(k, [''])[0] for k in ('client_id', 'config_id', 'redirect_uri'))
            if cid and cfg: break
            print('  Esse texto nao e o endereco de login: nao achei client_id e config_id nele.')
        if volta and volta != f'{S}/oauth/instagram': print(f'  ATENCAO: o retorno salvo no app e {volta}. Troque para {S}/oauth/instagram, senao a ligacao falha.')
        sec = pede('Chave secreta do app (Configuracoes do app, Basico)'); tokw = secrets.token_urlsafe(18)
        seg = {'IG_APP_ID': cid, 'IG_CONFIG_ID': cfg, 'IG_APP_SECRET': sec, 'IG_WEBHOOK_TOKEN': tokw}
        print(f'\nSe a Meta pedir webhook: endereco {S}/webhook/instagram e token de verificacao {tokw}\n')
    else:
        v1 = pede(r1); v2 = pede(r2)
        if v1 == v2: sys.exit('Os dois valores vieram iguais. Nada foi alterado.')
        seg = {k1: v1, k2: v2}
    envia_segredos(seg); limpa_area_de_transferencia()
    print(f'Pronto. Abra {S}/#contas e ligue as contas do {rede}.')


# ---------------------------------------------------------------- Buffer
BUFFER_API = 'https://api.buffer.com'; NOME_REDE = {'instagram': 'Instagram', 'tiktok': 'TikTok', 'youtube': 'YouTube'}
so_letras = lambda t: re.sub(r'[^a-z0-9]', '', t.lower().translate(str.maketrans('áàâãéêíóôõúç', 'aaaaeeiooouc')))


def buffer_pede(chave, query, variaveis=None):
    req = urllib.request.Request(os.environ.get('BUFFER_API', BUFFER_API), data=json.dumps({'query': query, 'variables': variaveis or {}}).encode(),
                                 headers={'Authorization': 'Bearer ' + chave, 'Content-Type': 'application/json', 'User-Agent': UA})
    try: txt = urllib.request.urlopen(req, timeout=60).read().decode()
    except urllib.error.HTTPError as x: txt = x.read().decode()
    except urllib.error.URLError as x: raise RuntimeError(f'Nao consegui falar com o Buffer ({x.reason}).')
    try: j = json.loads(txt)
    except ValueError: raise RuntimeError('O Buffer respondeu algo que nao e JSON: ' + txt[:160])
    if j.get('errors'):
        e = j['errors'][0]; cod = (e.get('extensions') or {}).get('code')
        raise RuntimeError('O Buffer nao aceitou esta chave.' if cod == 'UNAUTHENTICATED' else 'O Buffer segurou os pedidos por limite de uso. Tente em alguns minutos.' if cod == 'RATE_LIMIT_EXCEEDED' else 'O Buffer respondeu: ' + str(e.get('message'))[:200])
    return j.get('data') or {}


def buffer_canais(chave):
    out = []
    for o in buffer_pede(chave, 'query { account { organizations { id name } } }')['account']['organizations']:
        for c in buffer_pede(chave, 'query($org: OrganizationId!) { channels(input: { organizationId: $org }) { id name displayName service isDisconnected isLocked } }', {'org': o['id']})['channels']:
            out.append((c['service'], c.get('displayName') or c['name'], 'desligado no Buffer' if c.get('isDisconnected') else 'travado no Buffer' if c.get('isLocked') else ''))
    return out


def api(caminho, corpo=None, tentativas=1):
    for k in range(tentativas):
        req = urllib.request.Request(site() + caminho, data=json.dumps(corpo).encode() if corpo is not None else None,
                                     headers={'Authorization': 'Bearer ' + token(), 'Content-Type': 'application/json', 'User-Agent': UA})
        try: return json.loads(urllib.request.urlopen(req, timeout=180).read())
        except urllib.error.HTTPError as x:
            j = json.loads(x.read().decode() or '{}')
            if j.get('sem_chave') and k < tentativas - 1: time.sleep(5); continue     # logo depois do envio, o segredo leva uns segundos para aparecer
            sys.exit('O painel respondeu: ' + str(j.get('erro') or x.code))


def buffer_mostra(R):
    for x in R.get('ligadas', []): print(f"  ligado no painel: {NOME_REDE.get(x['rede'], x['rede'])} {x['nome']}" + (f" (no lugar da conta direta {x['no_lugar_de']})" if x.get('no_lugar_de') else ''))
    for x in R.get('fora', []): print('  ficou de fora:', x)
    if not R.get('ligadas'): print('  Nenhum canal ligado. Ligue Instagram, TikTok e YouTube na conta do Buffer e rode de novo com --canais.')


def buffer(a):
    perfis = {p['slug']: p for p in config()['perfis']}
    if not a or a[0] not in perfis: sys.exit('Use: python3 painel.py buffer <perfil> [--canais | --teste]. Perfis: ' + ', '.join(perfis))
    slug = a[0]; pf = perfis[slug]
    if '--teste' in a:
        R = api('/api/buffer', {'slug': slug, 'teste': True}); print(f"Ensaio do Buffer de {pf['nome']} com o video {R['video']} (rascunho, nada e publicado):")
        for x in R['ensaio']:
            v = x.get('video'); print(f"  {NOME_REDE.get(x['rede'], x['rede'])} {x['nome']}: " + (f"aceito como rascunho, video {v['tipo'] + (', copiado para o Buffer' if v['no_buffer'] else ', ainda no endereco do painel') if v else 'nao devolvido'}" if x.get('ok') else f"FALHOU: {x.get('msg') or 'ficou como ' + str(x.get('status'))}")
                                      + ('' if x.get('apagado') or not x.get('status') else f". ATENCAO: o rascunho nao foi apagado ({x.get('sobra')}). Apague no Buffer."))
        if not R['ensaio']: print('  Nenhum canal do Buffer ligado a este perfil.')
        return
    if '--canais' in a: print(f"Buffer de {pf['nome']}:"); buffer_mostra(api('/api/buffer', {'slug': slug})); return
    print(f"Chave do Buffer de {pf['nome']}. Entre no Buffer com a conta deste perfil, abra publish.buffer.com/settings/api e crie uma chave.\n")
    v = pede('Chave do Buffer', minimo=20)
    try: cs = buffer_canais(v)
    except RuntimeError as x: sys.exit(f'{x} Nada foi alterado.')
    print('  canais nesta conta do Buffer: ' + (', '.join(f'{NOME_REDE.get(s, s)} {n}' + (f' ({p})' if p else '') for s, n, p in cs) or 'nenhum ainda'))
    alvo = [so_letras(pf.get('arroba', ''))[:6], so_letras(pf['nome'])[:6]]
    if cs and not any(t and t in so_letras(n) for _, n, _ in cs for t in alvo) and not input(f"  ATENCAO: nenhum canal tem nome parecido com {pf['nome']}. E a conta certa? (s/n) ").strip().lower().startswith('s'): sys.exit('Nada foi alterado.')
    envia_segredos({'BUFFER_' + slug.upper(): v}); limpa_area_de_transferencia()
    print('  enviada ao Worker.'); buffer_mostra(api('/api/buffer', {'slug': slug}, tentativas=6))
    print(f'Pronto. Se ligar mais uma rede no Buffer depois, rode: python3 painel.py buffer {slug} --canais')


def puxa():
    R = api('/api/estado'); (RAIZ / 'estado.json').write_text(json.dumps(R, ensure_ascii=False, indent=1, sort_keys=True) + '\n')
    print(f'{len(R)} posts com estado no painel, gravados em estado.json')


if __name__ == '__main__':
    a = sys.argv[1:]; cmd = a[0] if a else ''
    if cmd == 'dados': dados()
    elif cmd == 'deploy': dados(); sys.exit(subprocess.run(['npx', 'wrangler', 'deploy'], cwd=WORKER).returncode)
    elif cmd == 'segredos': segredos()
    elif cmd == 'acesso': acesso()
    elif cmd == 'app': app(a[1] if len(a) > 1 else '')
    elif cmd == 'buffer': buffer(a[1:])
    elif cmd == 'puxa': puxa()
    else: print(__doc__)
