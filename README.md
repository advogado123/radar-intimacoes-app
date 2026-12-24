# Radar de Intimações

Aplicativo gratuito que acompanha as publicações do **Diário de Justiça Eletrônico Nacional (DJEN/CNJ)** pelo número da OAB e mostra o **prazo processual provável** de cada uma.

**Acesse e instale:** https://advogado123.github.io/radar-intimacoes-app/

## Como instalar

- **Android (Chrome):** abra o link, toque no menu ⋮ e em **Instalar app**.
- **iPhone e iPad (Safari):** abra o link, toque em **Compartilhar** e em **Adicionar à Tela de Início**.
- **Windows, Mac e Linux (Chrome ou Edge):** abra o link e clique no ícone de instalar na barra de endereço.

Depois de instalado, o Radar abre como aplicativo, com ícone próprio, e funciona sem internet com as publicações já baixadas.

## O que faz

- Consulta o DJEN por uma ou várias OABs e lista as publicações dos últimos 30 dias.
- Calcula o prazo provável: a publicação conta no 1º dia útil após a disponibilização e a contagem começa no dia útil seguinte (CPC, art. 224; Lei 11.419, art. 4º; Res. CNJ 455/2022).
- Lê o prazo no texto ("15 (quinze) dias", "em cinco dias", "48 horas") ou aplica a regra do tipo de ato: apelação, agravo, recurso inominado, recurso ordinário, embargos de declaração.
- Conta em dias úteis no cível, no trabalho e no Juizado, e em dias corridos no criminal (CPP, art. 798) e na infância (ECA, art. 152).
- Considera feriados nacionais, o calendário do TJSP de 2026 e 2027, os feriados da Justiça Federal (Lei 5.010/66), o recesso de 20/12 a 06/01 e a suspensão de prazos até 20/01. Feriados municipais podem ser cadastrados no app.
- Marca as publicações novas, avisa por notificação e faz nova busca a cada 30 minutos enquanto o app está aberto.
- Gera um arquivo de agenda (.ics) com o vencimento provável, para o Google Agenda, Outlook ou o calendário do celular.

## Privacidade

Não há cadastro nem servidor do Radar. A consulta sai direto do aparelho para o DJEN, e a OAB e as publicações ficam só no navegador de quem usa.

## Limites

O prazo é uma **estimativa**. Não entram feriados municipais não cadastrados, suspensões de expediente de cada tribunal, indisponibilidade do sistema nem prazos em dobro (Fazenda Pública, Defensoria, litisconsortes com procuradores diferentes). Confira sempre no processo. O Radar não é um serviço oficial do CNJ nem de tribunal.

O DJEN só responde a conexões do Brasil, então o app precisa ser usado a partir de uma internet brasileira (sem VPN para o exterior).

## Para quem mantém o código

- Arquivos: `index.html` (tela), `app.js` (busca, armazenamento e telas), `prazos.js` (contagem de prazos), `sw.js` (uso sem internet), `manifest.webmanifest` (instalação).
- Testes: `npm install` e `npm test`. Cobrem a contagem (comparada com o Painel de Prazos em mais de mil datas), a leitura das publicações e as telas com um DJEN simulado.
- Todo fim de ano: acrescentar o provimento do TJSP do ano seguinte em `prazos.js` (`TJSP` e `TJSP_ANOS`) e mudar a versão do cache em `sw.js`.

Projeto independente de Glauko Marques Gomes · Legal Tech.

Contato para dúvidas, sugestões ou erros: glauko.advogado@hotmail.com
