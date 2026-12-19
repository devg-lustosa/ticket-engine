# Design System do Ticket Engine

Contrato de interface para comprador, organizador e portaria. Leia antes de criar uma tela ou componente. Atualizado em 12/11/2026. A base descrita aqui está no código; a adoção em formulários antigos ainda é parcial.

## Produto e tarefas

| Perfil | Após o login | Botões da barra | Tarefa principal |
|---|---|---|---|
| Visitante | `/eventos` | Início · Ajuda | Escolher evento e ingresso |
| Comprador | `/eventos` | Início · Meus ingressos · Ajuda | Comprar e apresentar o ingresso |
| Organizador | `/eventos` | Início · Gestão · Portaria · Meus ingressos · Ajuda | Preparar evento e acompanhar vendas |
| Porteiro (`STAFF`) | `/portaria` | Início · Portaria · Meus ingressos · Ajuda | Escolher evento e registrar entrada |

**Início** é sempre o catálogo público `/eventos`. **Gestão** abre `/painel`, onde ficam os eventos do organizador, Criar evento e as abas Equipe e Configurações. `/` resolve a sessão e encaminha conforme `homeForRole`; o porteiro continua entrando direto na portaria. Um organizador também pode comprar e operar a portaria. O schema tem uma role por usuário; não há perfil `ADMIN` nem seletor que aumente permissões. Fonte: [navigation.ts](../src/lib/navigation.ts), [page.tsx](../src/app/page.tsx).

## Navegação

[AppNavigation](../src/components/app-navigation.tsx) oferece marca, identificação do perfil, tema, conta e uma linha de botões por tarefa. Fonte das listas: [navigation.ts](../src/lib/navigation.ts).

- **Sem menus suspensos na barra.** Cada tarefa é um botão direto com ícone e nome, para quem não conhece o sistema não precisar abrir listas para achar o caminho. Subpáginas ficam dentro da seção (ex.: Equipe dentro de Gestão) e mantêm o botão da seção destacado.
- Barra flutuante centralizada, com largura limitada. Em telas pequenas os botões viram ícone em cima e nome embaixo, distribuídos na largura, e a conta usa ícone com nome acessível. Não esconder o nome do botão: o ícone sozinho não basta.
- Os únicos painéis que abrem são a busca e o menu da conta (Minha conta, Perfil e privacidade, Sair). Escape fecha e devolve foco ao acionador. Clique externo fecha o painel.
- Busca filtra páginas e ações permitidas ao perfil, incluindo as subpáginas (Criar evento, Equipe, Configurações, Acessibilidade); não pesquisa registros do banco. Atalho Control+K ou Command+K.
- `aria-expanded`, `aria-controls`, `aria-current`, rótulos e foco visível comunicam estado. Esconder um link não substitui autorização no servidor.
- A navegação não aparece nos formulários de autenticação. As páginas mantêm seus títulos e ações locais.
- `/dashboard` e `/dashboard/novo` encaminham aos fluxos canônicos do painel. Não criar outro painel com cálculos próprios.

## Tokens e composição

Fonte visual: [globals.css](../src/app/globals.css). Marca e metadados: [site.ts](../src/config/site.ts). Troca de marca precisa manter esses dois arquivos consistentes; o objeto TypeScript não injeta cores automaticamente no CSS.

| Elemento | Regra implementada |
|---|---|
| Tipografia | Inter pelo `next/font`; fallback do sistema. Evitar outro download de fonte no CSS |
| Paleta | Preto e amarelo. Escuro: fundo `#0a0a0a`, cartão `#141414`, borda `#2a2a2a`. Claro: fundo branco, texto `#0a0a0a`, rodapé preto |
| Ação primária | `--brand-500: #facc15`; hover `--brand-600: #eab308`; texto **preto** (`text-brand-fg` / `--brand-fg`). Nunca texto branco sobre amarelo |
| Superfícies | `background`, `card`, `muted`; bordas `border` e `card-border`. `gray-*` e `slate-*` do Tailwind foram redefinidos como neutros |
| Texto | `foreground` para conteúdo; `muted-fg` para apoio |
| Resultado | `success`, `error`, `warning`; no escuro o aviso é laranja para não se confundir com a marca |
| Marca no texto | `text-brand` e texto `--brand-500` usam `--brand-text`: dourado `--brand-700: #a16207` no claro (amarelo puro não tem contraste sobre branco) e amarelo `--brand-500` no escuro |
| Foco | `--focus-ring`: preto no claro, amarelo no escuro; também aplicado aos `ring-brand` |
| Forma | Tokens de raio existentes, de 4 a 24 px; 10 px nos controles novos |
| Espaço | Escala Tailwind em múltiplos de 4 px; conteúdo com respiro de 16 px no celular |
| Largura | Até 1152 px na navegação e catálogo; formulários e ajuda mais estreitos |
| Alvos | Controles novos com altura mínima de 44 px |

Classes compartilhadas: `ui-button`, `ui-input`, `nav-control`, `nav-popover`. Elas cobrem a navegação e as novas superfícies. Não há biblioteca completa de componentes nem Storybook. Só extrair outro componente quando houver reaproveitamento real.

## Estrutura vertical

`body` e `#conteudo` formam colunas flexíveis com altura mínima da janela. O [layout do catálogo](../src/app/eventos/layout.tsx) distribui o espaço entre o conteúdo e o rodapé, que fica fora de `main`. Em uma página curta, o rodapé termina na base da janela; em uma página longa, segue o conteúdo no fluxo normal. Não usar posição fixa nem repetir `min-h-dvh` dentro do espaço que já inclui a navegação. O mesmo layout atende lista, vazio e erro.

## Tooltips

[TooltipLayer](../src/components/tooltip-layer.tsx) atende controles com `data-tooltip` por uma camada única, sem uma instância por ícone. Mostra descrição por hover e foco, aceita Escape e permite mover o ponteiro ao texto. Renderiza em portal para não cortar o texto em cards com `overflow: hidden`; dentro de diálogo nativo, hospeda o portal no próprio diálogo para permanecer acima do fundo inerte. Ações principais também mantêm texto visível. Ícones decorativos junto de títulos não são controles.

Ativar um controle fecha sua legenda para liberar o menu ou diálogo aberto. Escape também limpa a legenda após o retorno de foco do menu; o foco restaurado não deve recriar um tooltip sobre o próximo controle.

`npm run check:ui` confere botões e links com Lucide/SVG; foram identificados 81 controles. A checagem comprova presença da descrição no código. A [rodada de navegador](testes-locais.md) verificou tooltips e estados selecionados; isso não garante a qualidade de toda legenda.

## Tema

O [controle de tema](../src/components/theme-toggle.tsx) mantém o nome acessível e o tooltip “Alternar entre tema claro e escuro” em todas as renderizações. O servidor não conhece a preferência salva no navegador; esses atributos não podem depender de `resolvedTheme` no HTML inicial. Os dois ícones já são renderizados juntos e o CSS escolhe qual mostrar; o clique continua alternando a preferência pelo `next-themes`. [Regressão e capturas](testes-locais.md#correção-posterior-hidratação-do-tema).

As variantes `dark:` do Tailwind seguem a classe `.dark` aplicada pelo `next-themes`, conforme `@custom-variant` em [globals.css](../src/app/globals.css). A preferência do sistema só decide o tema quando essa é a opção selecionada; ícones e utilitários não podem ignorar uma escolha manual diferente.

## Hierarquia e linguagem

- Um `h1` nomeia a tarefa da página; `h2` organiza seções. A ação principal usa verbo: “Escolher ingressos”, “Criar evento”, “Validar”.
- Cards de eventos mostram nome, data de Brasília, local, menor preço disponível e ação. A disponibilidade é confirmada no servidor ao reservar.
- Informar o que ocorreu e o próximo passo. Não prometer “100% seguro”, aprovação garantida ou prazo instantâneo do gateway.
- Não mostrar nomes de variáveis, `.env`, SQL ou stack trace para o comprador. Exemplo: mapa indisponível orienta a consultar o endereço.
- Não criar contatos, documentos da empresa ou links `#` fictícios. Rodapé aponta para ajuda e termos existentes.
- Valores usam BRL e duas casas; cálculos de negócio usam centavos. “Líquido estimado” deve continuar identificado como estimativa.

## Estados obrigatórios

| Estado | Tratamento |
|---|---|
| Carregando | Desabilitar repetição da ação e manter contexto |
| Vazio | Explicar ausência e oferecer próximo passo possível |
| Inválido | Dizer qual dado corrigir; preservar dados já informados |
| Em verificação | Consultar o mesmo pedido; não sugerir gerar outra cobrança |
| Entrada confirmada | Nome, evento e confirmação em texto; som como apoio |
| Entrada recusada | Motivo em texto; bip de erro quando permitido pelo navegador |
| Offline | Evento, data da lista e quantidade de pendências visíveis |
| Sem internet fora da contingência | Aviso permanente com o nome do aparelho que está validando |
| Conflito offline | Participante, horário e aparelho das duas entradas; preservar até a revisão do operador |

## Acessibilidade

O primeiro link pula para `#conteudo`, que recebe foco. Há foco visível, idioma `pt-BR`, nomes acessíveis nos controles novos e preferência `prefers-reduced-motion`. Resultados de portaria usam `status` ou `alert`; cor e áudio não são o único sinal.

Transferência, reembolso e cortesia usam diálogo nativo, com nome, fundo inerte, Escape e retorno de foco. Os formulários de checkout/evento/cupons associam os rótulos aos campos. QR de ingresso tem nome acessível; QR Pix preserva a proporção quadrada em tela estreita.

Isso não certifica conformidade WCAG do produto inteiro. Faltam auditoria com leitor de tela, uso com zoom de 200%/400%, medições de todos os estados e teste com operadores em aparelhos reais. Outros modais legados e o leitor de terceiros ainda precisam dessa revisão; consulte os limites da validação local.

## Ajuda e evolução

[Central de ajuda](../src/app/ajuda/page.tsx): compra, organização, portaria, reembolso e acessibilidade. Cada regra de interface deve apontar para uma regra real do servidor.

Próxima revisão de produto: observar uma compra, uma publicação e uma entrada com usuários dos três perfis. Medir tarefa concluída, erros e pontos de hesitação. Só depois ampliar identidade visual, filtros, atalhos e personalização.

Arquitetura e limites operacionais: [System Design](system-design.md). Resultado dos checks e trade-offs: [relatório](relatorio-implementacao.md).
