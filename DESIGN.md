---
version: v2-moita
name: Lurkerino
description: Preguiça tan espiando entre duas moitas — folha, contorno grosso, olho aberto.
colors:
  bg: "#00261c"
  surface: "#0b3724"
  bush: "#325f32"
  bush-light: "#607342"
  leaf: "#71904c"
  leaf-light: "#a9c47e"
  accent-tan: "#d3a977"
  title-tan: "#e3bc8a"
  brown: "#583926"
  outline: "#04170f"
  ink: "#f2ead8"
  muted: "#c4d2b8"
  live: "#e91916"
  attention: "#f5a623"
typography:
  body:
    fontFamily: Segoe UI
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.45
  title:
    fontFamily: Segoe UI
    fontSize: 18px
    fontWeight: 700
rounded:
  leaf: 18px 5px 18px 5px
  leaf-mirror: 5px 18px 5px 18px
  leaf-sm: 12px 4px 12px 4px
  card: 22px 8px 22px 8px
spacing:
  sm: 8px
  md: 14px
components:
  button-primary:
    backgroundColor: "{colors.leaf}"
    textColor: "#0a2115"
    rounded: "{rounded.leaf}"
    padding: 10px
  button-secondary:
    backgroundColor: "{colors.bush}"
    textColor: "#f0eedd"
    rounded: "{rounded.leaf-mirror}"
    padding: 10px
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: 18px
  badge-live:
    backgroundColor: "{colors.live}"
    textColor: "#ffffff"
    rounded: "{rounded.leaf-sm}"
    padding: "{spacing.sm}"
---

# DESIGN.md — Lurkerino v2 "moita" (2026-12-30, implementado na v3.8.2)

Decisão do Bio: a arte aprovada da preguiça tan/marrom espiando entre
duas moitas (um olho aberto com brilho branco, o outro fechado) é a
referência oficial de ícone, botões, fundo e cores — "botões com
personalidade, nada genérico", tamanho/forma/cores vindos da arte.
A v1 "vigia noturno" (v3.8.0) fica como histórico: o verde-farol
`#3fae7a` e o fundo tinta saíram; o que sobrevive da v1 é a regra
**estado = cor + forma + rótulo** e os tokens únicos idênticos no
popup e no painel.

## Identidade

**A preguiça na moita.** O Lurkerino não vigia de uma torre: ele
espreita escondido entre as folhas, um olho aberto, enquanto o Bio
descansa. Tudo na interface nasce da arte: fundo de floresta
profunda, superfícies de moita, folha clara onde se clica, tan da
preguiça onde o olho dela está (título, modo ativo, foco), contorno
escuro grosso em volta de cada forma — igual ao traço da ilustração.

## Paleta extraída da arte (amostragem de pixels, 2026-12-30)

| Cor da arte | Hex amostrado | Token | Papel |
|---|---|---|---|
| fundo floresta profunda | `#00261c` / `#01271d` | `--bg` | fundo da tela |
| moita escura (sombra) | `#0b3724` | `--surface` | card, superfície |
| fundo do contorno | `#05221a` | `--surface-deep` | input, selo, vazio |
| moita média | `#325f32` | `--bush` / `--secondary` | botão secundário |
| moita clara | `#607342` | `--bush-light` | textura, apoio |
| folha clara (manchas) | `#71904c` | `--leaf` / `--primary` | botão principal |
| folha clareada (hover/texto) | derivado `#86a75c` / `#a9c47e` | `--primary-hover` / `--leaf-light` | hover, detalhe |
| rosto tan da preguiça | `#d3a977` | `--accent` | modo ativo, olho, acento |
| tan clareado p/ título | derivado `#e3bc8a` | `--title` / `--focus` | h1/h2, foco de teclado |
| cabeça/nariz marrom | `#583926` | `--brown` | reserva quente, perigo |
| contorno escuro grosso | `#04170f` (derivado do `#002019`) | `--outline` | borda 2px + sombra sólida |
| creme quente (texto) | derivado `#f2ead8` | `--ink` | texto principal |
| sálvia clara | derivado `#c4d2b8` / `#a8bfa0` | `--muted` / `--faint` | texto secundário/hint |

Derivados existem só pra contraste AA ou estado (hover); a matiz é
sempre a da arte. Cor nova só entra como token nomeado aqui primeiro.
Live `#e91916` e atenção `#f5a623` são cores de estado herdadas da
v1 — não são identidade, são sinal.

## Formas: folha e orgânico, nunca retângulo genérico

- **Botão primário = folha** apontando pra direita:
  `border-radius: 18px 5px 18px 5px`, contorno `--outline` de 2px,
  sombra sólida deslocada `3px 3px 0` (sem blur — é o traço da arte,
  não elevação de material design).
- **Botão secundário = folha espelhada** (`5px 18px 5px 18px`) em
  verde-moita: primário e secundário se olham como as duas moitas.
- **Mini** é a mesma folha em escala proporcional
  (`12px 4px 12px 4px` espelhado, sombra 2px).
- **Cards** orgânicos `22px 8px 22px 8px`, alternando espelhado
  (`:nth-of-type(even)` / `:nth-child(even)`) pra lista não virar
  grade de caixas iguais; contorno 2px + sombra sólida 4px.
- **Avatar** em folha `16px 6px 16px 6px` com contorno; ao vivo ganha
  contorno vermelho grosso, sem resposta tracejado âmbar.
- **Ícone** (16/48/128) é a própria arte com crop fechado no rosto +
  moitas, legível em 16px (rosto tan, orelhas, brilho do olho).
- **Fundo** com textura sutil de folhas em CSS puro
  (`radial-gradient` elíptico bem apagado nos cantos), sem imagem
  externa, sem poluir a leitura.
- **Olho no resumo**: aberto (tan com pupila e brilho) = monitorando;
  risco de olho fechado = desligado. O texto diz o mesmo em palavras.
- **Folhinha** antes de cada h2 do painel marca a seção.

## Regras de botão e estado

| Estado | Comportamento |
|---|---|
| normal | folha clara (primário) / moita (secundário), contorno 2px, sombra 3px |
| hover | sobe 1px (`translate(-1px,-1px)`), clareia, sombra cresce pra 4px |
| active | afunda 2px, sombra encolhe pra 1px — apertou a folha |
| disabled | apagado (opacity .45), sem sombra, sem movimento, cursor proibido |
| foco (teclado) | outline tan 3px com offset 2px, sempre visível |
| mode-switch ativo | tan da preguiça (`--accent`) com texto marrom escuro, peso 800 |
| danger | marrom-avermelhado `#5a2a22` + texto `#ffc4a8`, só no hover do remover |

Transição curta (0.12s) só de transform/cor/sombra; com
`prefers-reduced-motion` o movimento some e fica só a cor.

## Acessibilidade (medido, não achado)

Contraste WCAG calculado sobre os fundos reais — texto normal ≥ 4.5:1:

- `--ink` sobre `--bg` 13,6:1 · sobre `--surface` 11,1:1
- `--title` (tan) sobre `--bg` 9,1:1 · sobre `--surface` 7,5:1
- `--muted` sobre `--bg` 10,3:1 · `--faint` sobre `--bg` 8,2:1
- texto do primário `#0a2115` sobre folha `#71904c` 4,7:1 (hover 6,2:1)
- texto do secundário `#f0eedd` sobre moita `#325f32` 6,4:1
- modo ativo `#2e1c0e` sobre tan `#d3a977` 7,5:1
- AO VIVO branco sobre `#e91916` 4,6:1 · atenção 9,3:1 · perigo 7,7:1

Estado nunca é só cor: selo com **cor + forma + rótulo** (AO VIVO
círculo cheio · OFFLINE círculo vazado · PAUSADO duas barras · SEM
RESPOSTA losango tracejado · VERIFICANDO arco aberto), olho
aberto/fechado com o resumo em texto, foco visível AA, movimento
reduzido respeitado. Recompensas continuam desligadas por padrão e
nenhuma ação que gasta existe na UI (regra do produto).

## Proibições (don'ts)

- Nada genérico: sem retângulo de raio uniforme como botão/card, sem
  sombra borrada, sem gradiente roxo/azul, sem glow, sem glass.
- Sem cor fora dos tokens; sem imagem externa de fundo; sem emoji
  como ícone de interface (os emojis de modo são conteúdo, não UI).
- Sem copiar identidade da Twitch. Sem estado só por cor.
- Popup e painel sempre com o bloco `:root` idêntico — divergiu, errou.

## Checklist antes de entregar tela nova

Prévia popup + painel lado a lado · ícone legível em 16px · estados
todos visíveis (cor+forma+rótulo) · foco por teclado · contraste do
texto-suave · nenhuma cor fora dos tokens · recolhido do Vivaldi só
com o cabeçalho · recompensa desligada óbvia.

## Respiro dos cartões (v3.8.3)

Cartão nunca espreme texto: no popup, avatar+selo+status ocupam a
primeira linha e as ações vão pra segunda, alinhadas à direita;
status quebra em até 2 linhas (elipse só além disso) e o selo nunca
vaza do cartão. No painel, nome/status quebram em até 2 linhas e
jogo/título em até 3, com o texto completo no hover. Identidade,
paleta e forma folha intactas — só layout.
