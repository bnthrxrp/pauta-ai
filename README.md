# painel-agendamento

Painel web para aprovar e agendar vídeos curtos e longos em TikTok, Instagram Reels, YouTube Shorts e YouTube, rodando inteiro num Cloudflare Worker no plano grátis.

A ideia: você produz os vídeos no seu computador, um script monta o calendário e sobe tudo para o Worker, e no celular você só olha, aprova ou mexe no dia e na hora. Um robô no Worker confere de hora em hora e publica (ou deixa agendado) o que foi aprovado.

*English summary at the end.*

## O que o painel faz

- **Calendário** por semana e por mês, com a capa, a legenda e o vídeo de cada post, por perfil.
- **Aprovação** de um post ou de vários de uma vez (selecionar vários, aprovar, tirar aprovação, adiantar ou adiar um dia), com desfazer e atalhos de teclado.
- **Publicação** pelo robô de hora em hora, ou na hora com "publicar agora". No YouTube e no Buffer o post já fica agendado com antecedência.
- **Contas**: liga cada perfil direto às APIs (Instagram pelo login unificado da Meta, YouTube, TikTok) ou por uma conta do Buffer, que cobre as três redes curtas.
- **Números**: busca visualizações e afins das contas ligadas e guarda um histórico.
- **Estoque**: mostra o que ainda não tem data ou não tem vídeo.

## Como funciona

```
seu computador                              Cloudflare
┌────────────────────────┐   deploy   ┌──────────────────────────────────────┐
│ conteudo/<perfil>/...  │──────────▶ │ Worker                                │
│ painel.py dados        │            │  • login (senha pbkdf2, cookie HMAC)  │
│   → worker/public/     │            │  • arquivos estáticos atrás do login  │
│     dados.json, m/     │            │  • KV: estado, tokens (AES-GCM), log  │
└────────────────────────┘            │  • Durable Object: fila de gravação   │
          ▲  painel.py puxa           │  • cron de hora em hora: o robô       │
          └───────────────────────────│  • /pub/: vídeo com link assinado     │
                                      └──────────────┬───────────────────────┘
                                                     ▼
                                   Buffer · Instagram · YouTube · TikTok
```

- Tudo, inclusive vídeos e capas, só sai depois do login.
- As redes baixam o vídeo por um link assinado com prazo (`/pub/<exp>.<hmac>/<id>.mp4`). Vídeo acima de 24 MiB vai em partes de 20 MiB e o Worker junta na hora de servir, porque o Workers limita cada arquivo estático a 25 MiB.
- Os tokens das contas ligadas ficam no KV cifrados com AES-GCM (chave `CHAVE_COFRE`).
- Toda gravação de estado passa por um Durable Object, uma de cada vez, para o celular e o robô não se atropelarem.

## Requisitos

- Conta no Cloudflare (o plano grátis serve).
- Node.js 18+ (para o `wrangler`) e Python 3.9+.
- Opcional: `pip install pillow` para gerar as miniaturas das capas e `ffprobe` (do ffmpeg) para ler a duração dos vídeos.

## Instalação

```bash
git clone https://github.com/<voce>/painel-agendamento && cd painel-agendamento
cd worker && npm install && npx wrangler login
npx wrangler kv namespace create KV     # cole o id em worker/wrangler.jsonc
cd ..
```

1. Em `worker/wrangler.jsonc`, troque `<sua-conta>` pelo seu subdomínio do workers.dev (aparece no painel do Cloudflare) e confira `FUSO` e `IDIOMA`. Com domínio próprio, descomente `routes` e ponha o domínio em `SITE`; `SITE_VIDEO` continua no workers.dev.
2. Copie `exemplo/painel.json` para a raiz e ponha o mesmo endereço de `SITE` e os seus perfis (`slug` em minúsculas, sem espaço).
3. Copie `exemplo/conteudo` para a raiz e troque pelos seus posts.
4. Publique uma primeira vez e defina os segredos:

```bash
python3 painel.py deploy
python3 painel.py segredos
python3 painel.py acesso
```

Pronto: abra o endereço e entre com o login que você criou.

## Conteúdo

```
conteudo/
  meuperfil/
    perfil.jpg                 foto do perfil (opcional)
    001-primeiro-post/
      post.json
      video.mp4
      capa.png                 ou capa.jpg
```

`post.json`:

| campo | o que é |
|---|---|
| `titulo` | nome do post no painel |
| `data`, `hora` | `"2026-12-15"`, `"18:00"`, no fuso do painel |
| `redes` | qualquer de `tiktok`, `reels`, `shorts`, `youtube` |
| `legenda`, `hashtags` | texto do post |
| `fixado` | comentário para fixar depois de publicar |
| `longo` | `true` para vídeo longo do YouTube |
| `titulo_video` | título no YouTube (vídeo longo) |

Post sem `video.mp4` ou sem data vai para o estoque. Depois de mexer no conteúdo, rode `python3 painel.py deploy` de novo. O que você mudou no painel (aprovação, dia, hora, redes) fica guardado no Worker e não se perde com o deploy; `python3 painel.py puxa` baixa isso para `estado.json`.

## Ligando as contas

Cada caminho pede um app de desenvolvedor na rede. O comando mostra o endereço de retorno a registrar e lê as chaves sem mostrar na tela:

```bash
python3 painel.py app instagram
python3 painel.py app youtube
python3 painel.py app tiktok
```

Depois, no painel, abra **Contas** e ligue cada perfil.

Pelo Buffer não precisa de app: ligue as redes na conta do Buffer do perfil, crie uma chave de API e rode:

```bash
python3 painel.py buffer meuperfil
```

`--teste` manda um vídeo como rascunho a cada canal e apaga em seguida, sem publicar nada.

## Segredos do Worker

Nenhum segredo fica em arquivo do projeto. Os comandos do `painel.py` enviam direto com `wrangler secret bulk`, por um arquivo temporário com permissão 600 que é apagado na hora.

| segredo | quem cria |
|---|---|
| `USUARIO`, `SENHA_HASH`, `CHAVE_SESSAO` | `painel.py acesso` |
| `TOKEN_API`, `CHAVE_COFRE` | `painel.py segredos` (o token fica em `.painel-token`, fora do git, ou em `PAINEL_TOKEN`) |
| `IG_APP_ID`, `IG_APP_SECRET`, `IG_CONFIG_ID`, `IG_WEBHOOK_TOKEN` | `painel.py app instagram` |
| `YT_CLIENT_ID`, `YT_CLIENT_SECRET` | `painel.py app youtube` |
| `TT_CLIENT_KEY`, `TT_CLIENT_SECRET` | `painel.py app tiktok` |
| `BUFFER_<PERFIL>` | `painel.py buffer <perfil>` |

Trocar `CHAVE_COFRE` invalida os tokens das contas já ligadas. Trocar a senha encerra as sessões abertas.

## Limitações

- O fuso é fixo (`FUSO`, ex.: `-03:00`) e não segue horário de verão.
- A interface está em português.
- O plano grátis do Buffer limita quantos posts ficam agendados por canal; o robô agenda aos poucos.
- TikTok e Instagram exigem revisão do app para publicar em contas que não sejam de teste. Até lá, o Buffer é o caminho mais curto.
- Pensado para uma pessoa só: um login, sem papéis.

## Licença

MIT. Veja [LICENSE](LICENSE).

---

## English summary

A self-hosted approval and scheduling panel for short and long videos (TikTok, Instagram Reels, YouTube Shorts, YouTube), running entirely on a Cloudflare Worker (free plan). A local Python script (`painel.py`) builds the calendar from a `conteudo/` folder and deploys it; on your phone you review, approve or reschedule; an hourly cron publishes or pre-schedules approved posts, directly through each platform's API or through Buffer.

Setup: create a KV namespace, fill in `worker/wrangler.jsonc`, copy `exemplo/` to the repo root, then run `python3 painel.py deploy`, `python3 painel.py segredos` and `python3 painel.py acesso`. Secrets are sent straight to `wrangler secret bulk` and never stored in the repo. The UI is in Brazilian Portuguese. MIT licensed.
