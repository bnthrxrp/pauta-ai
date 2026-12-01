<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/marca/lockup-escuro.svg">
    <img src="docs/marca/lockup-claro.svg" alt="Pauta Aí" width="460">
  </picture>
</p>

<p align="center">
  <b>Aprove no celular. O robô publica.</b><br>
  Calendário, aprovação e publicação de vídeos curtos e longos para TikTok, Reels, Shorts e YouTube,<br>
  num Cloudflare Worker que roda no plano grátis.
</p>

<p align="center">
  <img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white">
  <img alt="Python 3.9+" src="https://img.shields.io/badge/Python-3.9%2B-3776AB?logo=python&logoColor=white">
  <img alt="Plano grátis" src="https://img.shields.io/badge/custo-plano%20gr%C3%A1tis-4FD08C">
  <a href="LICENSE"><img alt="Licença PolyForm Noncommercial 1.0.0" src="https://img.shields.io/badge/licen%C3%A7a-PolyForm%20Noncommercial-AB90FF"></a>
</p>

<p align="center">
  <img src="docs/capa.jpg" alt="O painel na semana, no computador e no celular" width="100%">
</p>

A **Pauta Aí** é um painel de agendamento para quem produz vídeo. Você produz os vídeos no seu computador. Um script monta o calendário e sobe tudo para o Worker. No celular, você só olha, aprova ou muda o dia e a hora. Um robô no Worker confere de hora em hora e publica (ou deixa agendado) o que você aprovou.

Sem servidor para manter, sem mensalidade de ferramenta de agendamento, e os seus vídeos e tokens ficam na sua conta do Cloudflare.

*English summary at the end.*

## A semana inteira numa tela

<img src="docs/telas/semana.jpg" alt="Visão da semana com os posts de três perfis">

Cada perfil tem a sua linha, cada post mostra capa, hora e situação. O topo diz quanto falta para o próximo post e o que o robô fez na última passada. Um clique em "Aprovar os 12 da semana" e pronto.

O post anda por uma trilha que o painel mostra em cores:

| | situação | o que quer dizer |
|---|---|---|
| 🟠 | **Esperando seu ok** | pronto, falta você aprovar |
| 🔵 | **Na fila do robô** | aprovado, o robô publica na hora marcada |
| 🟣 | **Agendado** | já está agendado na rede (YouTube, Buffer) |
| 🟢 | **No ar** | publicado, com link para o post |

## O que o painel faz

<table>
<tr>
<td width="50%"><img src="docs/telas/mes.jpg" alt="Calendário do mês"></td>
<td width="50%"><img src="docs/telas/fila.jpg" alt="Fila do robô"></td>
</tr>
<tr>
<td><b>Calendário</b> por semana e por mês, com a capa, a legenda e o vídeo de cada post, por perfil.</td>
<td><b>Fila</b>: o que o robô vai publicar e quando, e o que ainda não tem data ou vídeo (o estoque).</td>
</tr>
<tr>
<td width="50%"><img src="docs/telas/numeros.jpg" alt="Números das contas"></td>
<td width="50%"><img src="docs/telas/perfil.jpg" alt="Página de um perfil"></td>
</tr>
<tr>
<td><b>Números</b>: busca visualizações e afins das contas ligadas e guarda um histórico.</td>
<td><b>Perfis</b>: cada perfil com os seus posts, redes e contas.</td>
</tr>
<tr>
<td width="50%"><img src="docs/telas/contas.jpg" alt="Contas ligadas"></td>
<td width="50%"><img src="docs/telas/atividade.jpg" alt="Registro de atividade"></td>
</tr>
<tr>
<td><b>Contas</b>: liga cada perfil direto às APIs (Instagram pelo login unificado da Meta, YouTube, TikTok) ou por uma conta do Buffer, que cobre as três redes curtas.</td>
<td><b>Atividade</b>: tudo o que você e o robô fizeram, com hora.</td>
</tr>
</table>

E mais:

- **Aprovação** de um post ou de vários de uma vez (selecionar vários, aprovar, tirar aprovação, adiantar ou adiar um dia), com desfazer e atalhos de teclado.
- **Publicação** pelo robô de hora em hora, ou na hora com "publicar agora". No YouTube e no Buffer o post já fica agendado com antecedência.

## Feito para o celular

<table>
<tr>
<td width="25%"><img src="docs/telas/cel-semana.jpg" alt="Semana no celular"></td>
<td width="25%"><img src="docs/telas/cel-numeros.jpg" alt="Números no celular"></td>
<td width="25%"><img src="docs/telas/cel-perfil.jpg" alt="Perfil no celular"></td>
<td width="25%"><img src="docs/telas/cel-claro.jpg" alt="Tema claro no celular"></td>
</tr>
</table>

O mesmo painel vira lista do dia no celular, com a barra de abas embaixo. Tem tema escuro e claro.

<img src="docs/telas/claro-semana.jpg" alt="Visão da semana no tema claro">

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

## Marca

<img src="docs/marca/icone.svg" alt="Ícone da Pauta Aí" width="72" align="left">

Pauta é o nome da agenda de uma redação: o que vai ao ar, e quando. "Pauta aí" é o pedido: agenda isso aí. O símbolo é um P cujo miolo é um botão de play, e o "aí" vem no verde de "No ar". No ícone, o play fica no verde de "No ar". Os arquivos estão em [`docs/marca`](docs/marca): símbolo em uma cor, para fundo escuro e claro, ícone e as versões com o nome. O nome foi desenhado a partir da [Schibsted Grotesk](https://github.com/schibsted/schibsted-grotesk) (SIL Open Font License), convertida em contornos.

<br clear="left">

## Licença

[PolyForm Noncommercial 1.0.0](LICENSE). O código é aberto para ler, usar, modificar e compartilhar em uso pessoal, estudo, pesquisa, hobby e por organizações sem fins lucrativos. **Uso comercial não é permitido**, o que inclui vender o painel, oferecer como serviço pago ou usar dentro de uma empresa. Para uso comercial, fale com o autor.

Por não permitir uso comercial, esta licença não é "open source" na definição da OSI. O termo certo é código-fonte disponível (source-available).

---

## English summary

**Pauta Aí** (Brazilian Portuguese for "put it on the agenda"). **Approve on your phone. The robot publishes.** A self-hosted approval and scheduling panel for short and long videos (TikTok, Instagram Reels, YouTube Shorts, YouTube), running entirely on a Cloudflare Worker (free plan). A local Python script (`painel.py`) builds the calendar from a `conteudo/` folder and deploys it; on your phone you review, approve or reschedule; an hourly cron publishes or pre-schedules approved posts, directly through each platform's API or through Buffer.

Setup: create a KV namespace, fill in `worker/wrangler.jsonc`, copy `exemplo/` to the repo root, then run `python3 painel.py deploy`, `python3 painel.py segredos` and `python3 painel.py acesso`. Secrets are sent straight to `wrangler secret bulk` and never stored in the repo. The UI is in Brazilian Portuguese.

Licensed under [PolyForm Noncommercial 1.0.0](LICENSE): free for personal, research, hobby and nonprofit use; commercial use is not permitted. It is source-available, not OSI open source.
