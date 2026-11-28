# WhiteboardStruct

Quadro branco infinito do OpenStruct para aulas, reuniões e apresentações. A versão 0.1.0 usa React, TypeScript, Vite e Tauri 2. O editor e os arquivos funcionam localmente.

## Usar o quadro

1. Na abertura, confirme a pasta dos quadros ou escolha outra. No desktop, a sugestão inicial é `Documentos/WhiteboardStruct`. O aplicativo lembra a última pasta e oferece a troca na biblioteca.
2. Clique em **Novo quadro**, abra um quadro salvo ou use o modelo editável **Roteiro de aula**. Clique no título para renomear.
3. Desenhe com a caneta e o marca-texto. Escolha uma cor da paleta ou uma cor personalizada, ajuste o traço e use a borracha para apagar objetos. Clique com a ferramenta Texto para escrever. Um duplo clique na seleção permite editar textos e rótulos.
4. Em **Fluxograma**, escolha Processo, Decisão ou Início / fim e clique no quadro. Para ligar duas formas, escolha **Conectar** e clique na origem e no destino. A seta acompanha as formas quando são movidas.
5. Use **Inserir imagem**, arraste um arquivo para o quadro ou cole uma imagem com **Ctrl+V**. A seleção permite mover objetos e redimensionar imagens e formas pela alça inferior direita.
6. Clique em **Salvar**. O quadro aparece na biblioteca da pasta selecionada. **Exportar** grava uma cópia portátil. Na outra máquina, use **Abrir arquivo** e **Salvar** para incluí-la na biblioteca de destino.

A roda do mouse aplica zoom sobre o cursor. A mão, a tecla Espaço com arraste ou o botão do meio deslocam a vista. Em telas de toque, dois dedos movem a vista e ajustam o zoom. O modo **Apresentar** amplia a área visível e oculta as ferramentas de edição.

Cada traço, arraste, passagem da borracha ou edição de texto concluída ocupa um passo em **Desfazer**. **Esc** cancela a edição em andamento. Ao voltar ao conteúdo da última gravação, o indicador volta a **Salvo na pasta**. Você pode navegar e sair do quadro livremente. Para reabri-lo com o novo enquadramento, clique em **Salvar** depois de ajustar a vista.

### Criar um mapa mental

Escolha **Mapa mental** (G), clique onde deseja posicionar o tema central e dê um nome a ele. Selecione um tópico e clique em **Adicionar ramo** para criar um filho. A ordem de criação organiza os irmãos de cima para baixo.

Com o foco em um tópico, use **Tab** para criar um filho, **Enter** para inserir um irmão abaixo e **Shift+Enter** para inserir acima. Na raiz, os comandos de irmão criam um ramo no primeiro nível. As setas percorrem os tópicos pela posição no quadro. **Esc** volta à ferramenta Selecionar e **Shift+Tab** volta ao controle anterior.

Use **Renomear tópico**, **F2** ou um duplo clique para editar o nome. No campo de título, **Enter** confirma, **Shift+Enter** quebra a linha e **Esc** cancela. Os comandos de criação e renomeação também ficam na barra do tópico selecionado para mouse ou toque.

Arraste qualquer tópico com a ferramenta Selecionar para mover o mapa inteiro. Criar, renomear e mover são ações de **Desfazer**. **Salvar** e **Exportar** incluem todo o mapa no arquivo `.wbs`.

### Recuperar uma aula interrompida

Após um segundo de pausa na edição, o editor guarda um rascunho local com o quadro inteiro, as imagens e o enquadramento. Isso inclui o texto ainda aberto para digitação. **Rascunho recuperável às…** confirma que a gravação terminou. Uma falha aparece no editor com a opção **Tentar novamente**.

Se o aplicativo fechar inesperadamente, abra a mesma biblioteca. Em **Rascunhos de recuperação**, confira o título e o horário e escolha **Restaurar** para retomar a aula. O rascunho continua disponível até você salvar o quadro ou descartar a edição. **Salvar** grava o arquivo da biblioteca. **Exportar** gera uma cópia portátil.

| Ação | Atalho |
| --- | --- |
| Selecionar / mover a vista | V / H |
| Caneta / marca-texto / borracha | P / M / E |
| Texto / fluxograma / mapa mental / imagem | T / F / G / I |
| Encerrar edição de texto | Ctrl+Enter ou clique fora do texto |
| Mover objeto selecionado | Setas, ou Shift+setas para passos maiores |
| Copiar / recortar seleção | Ctrl+C / Ctrl+X |
| Colar no quadro de destino / duplicar com deslocamento | Ctrl+V / Ctrl+D |
| Colar a última seleção copiada nesta janela | Ctrl+Alt+V |
| Excluir seleção | Delete |
| Desfazer / refazer | Ctrl+Z / Ctrl+Shift+Z |
| Salvar / exportar cópia | Ctrl+S / Ctrl+Shift+S |
| Enquadrar os objetos / ajustar zoom | 0 / + e − |
| Sair da apresentação | Esc |

Para reutilizar conteúdo em outra aula, copie a seleção, abra a aula de destino e posicione o cursor sobre o quadro antes de colar. As imagens acompanham a cópia. Uma seta acompanha suas duas formas quando ambas são copiadas. Se o sistema bloquear o recorte, os originais permanecem no quadro. Use **Ctrl+Alt+V** para colar a cópia local em outra aula aberta na mesma janela.

## Arquivo portátil

Cada imagem pode ocupar até 24 MiB, com até 96 MiB de imagens por quadro.

A extensão **.wbs** identifica um pacote ZIP versionado. O arquivo `board.json` guarda todos os objetos em coordenadas do quadro, o enquadramento, a grade e os vínculos do fluxograma. As imagens originais em PNG, JPEG, WebP ou GIF ficam em `assets/`. O registro compacto `card.json` permite listar título, quantidade de objetos e miniatura sem descompactar todas as imagens.

O pacote inclui os elementos fora da região visível e preserva o zoom escolhido no momento da gravação. No desktop, a gravação usa um arquivo temporário na mesma pasta. Se outra janela salvar primeiro, escolha **Reabrir versão do disco** para abrir a versão mais recente e guardar suas edições em **Rascunhos de recuperação**, ou **Salvar cópia** para manter as duas versões na biblioteca. O nome da cópia recebe um sufixo numérico se já existir. Os salvamentos seguintes usam o arquivo escolhido.

Se o arquivo for movido ou removido, salve o quadro com outro nome. Se a pasta perder a permissão de acesso ou o pendrive for desconectado, reconecte-o e tente salvar novamente, selecione outra pasta ou exporte o quadro. Você pode cancelar a escolha e continuar editando. Ao escolher outra pasta, a biblioteca muda depois que a cópia for gravada.

Também é possível usar **Abrir arquivo** com uma aula em andamento. O editor valida o arquivo escolhido antes de oferecer a troca. Se a aula atual tiver alterações, você pode continuar editando, salvá-la ou descartá-la. Cada importação pode ser salva como uma cópia independente na biblioteca, com os mesmos IDs internos do documento de origem.

### Contrato do formato .wbs

Quadros sem mapas mentais são gravados no formato **v1**, usado pela versão 0.1.0 do aplicativo. Quadros com mapas usam o formato **v2**. O número em `board.json` identifica a estrutura dos dados e evolui independentemente da versão do aplicativo.

| Entrada do ZIP | Contrato da v1 |
| --- | --- |
| `card.json` | Primeiro registro, gravado sem compressão. Contém `title`, `count` e uma `preview` opcional em data URL. A biblioteca lê no máximo os primeiros 64 KiB. Um cartão ausente ou ilegível permite listar a aula pelo nome do arquivo. |
| `board.json` | JSON UTF-8 com `format` igual a `WhiteboardStruct`, `version` igual a `1`, `board` e `camera`. O quadro contém `id`, `title`, `created`, `grid`, `items` em ordem de desenho e `assets`, que associa cada ID de mídia ao tipo MIME. |
| `assets/<id>.<ext>` | Uma entrada por mídia usada. Dois objetos de imagem podem referenciar os mesmos bytes pelo campo `asset`. As extensões são `png`, `jpg`, `webp` e `gif`. |

O leitor v1 aceita a ausência da grade (ligada), da câmera (centro em 0, 0 e zoom de 100%) e do catálogo de mídias (vazio). Uma referência de imagem exige a mídia correspondente. Arestas guardam os IDs das duas formas em `from` e `to`. IDs repetidos, relações sem destino ou valores inválidos impedem a abertura.

A v2 mantém o envelope do pacote e acrescenta o objeto `mind-map` em `board.items`. O mapa contém `id`, `x` e `y` (centro do tema no quadro), `rootId` e `topics`. Cada tópico contém `id`, `label` e `parentId`. A raiz usa `parentId: null`. Os demais tópicos têm um pai do mesmo mapa e a ordem dos irmãos segue o vetor `topics`. Um mapa aceita até 500 tópicos com rótulos de até 72 caracteres. Mapas exigem um leitor v2. Quadros v1 reabrem com seus objetos e conexões originais.

Um campo opcional pode permanecer na v1 quando tiver um valor padrão e puder ser ignorado por um leitor anterior sem perder conteúdo da aula. Um novo tipo de objeto, uma mudança de significado ou um vínculo que um leitor anterior perderia exige uma nova versão. Ao introduzi-la, mantenha o normalizador da versão anterior e teste a migração com os arquivos históricos. O leitor verifica a versão antes de carregar as imagens.

A amostra de regressão foi gravada por `pack` e `thumbnail` do commit `22cbae2` da v0.1.0. Ela contém texto acentuado, um traço em coordenadas negativas, duas formas ligadas e duas figuras que compartilham uma imagem. [Abrir a amostra da v0.1.0](tests/fixtures/whiteboardstruct-0.1.0.wbs)

## Executar

Use Node.js 22.13 ou superior. Para o desktop, instale também Rust estável e os [pré-requisitos do Tauri para seu sistema](https://v2.tauri.app/start/prerequisites/).

```sh
npm ci
npm run desktop:dev
```

Para criar um instalador na plataforma correspondente, execute `npm run desktop:build -- --bundles nsis` no Windows ou `npm run desktop:build -- --bundles appimage` no Linux. Os pacotes ficam em `src-tauri/target/release/bundle/`.

Para usar a versão web, execute `npm run dev` e abra o endereço exibido. A opção **Neste navegador** mantém os quadros em IndexedDB, vinculados ao perfil e ao endereço do aplicativo. Navegadores com seletor de diretório também permitem escolher uma pasta física. A exportação e a abertura de arquivos funcionam nos dois modos.

## Abrir uma aula pelo gerenciador de arquivos

O instalador do Windows registra a extensão `.wbs`. No Explorador, dê dois cliques na aula. Se o Windows pedir um aplicativo, escolha **WhiteboardStruct**.

No Linux, guarde o AppImage em uma pasta permanente, torne-o executável e registre-o uma vez para o seu usuário. O comando abaixo usa os utilitários de integração do desktop (`shared-mime-info`, `desktop-file-utils` e `xdg-utils`). Ajuste o caminho para o nome do pacote baixado.

```sh
chmod +x "/caminho/WhiteboardStruct.AppImage"
"/caminho/WhiteboardStruct.AppImage" --integrar
```

Se mover o AppImage, execute novamente `--integrar` no novo caminho. Ao abrir uma aula pelo gerenciador, confirme a pasta da biblioteca se o aplicativo estiver iniciando. Um arquivo dessa pasta abre para edição no lugar. Um arquivo de fora abre como aula importada, e **Salvar** cria uma cópia na biblioteca.

Com o editor aberto, a aula chega à janela usada por último. Se houver edições pendentes, escolha **Salvar e abrir**, **Descartar** ou **Continuar editando**. Um arquivo ausente, danificado ou de uma versão mais recente abre um aviso com o motivo. Feche o aviso para retomar a aula ou a biblioteca. Para trabalhar em duas janelas, abra o aplicativo novamente pelo menu, sem selecionar um arquivo.

## Verificar

```sh
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

O teste de interface percorre desenho, edição, fluxograma, colagem pelo clipboard, gravação, listagem e abertura do arquivo em um segundo perfil sem acesso ao armazenamento do primeiro. Para executar com a versão web compilada, use os comandos abaixo.

```sh
python -m pip install playwright
python -m playwright install chromium
python tests/editor_smoke.py
```

O código é distribuído sob a licença MIT.
