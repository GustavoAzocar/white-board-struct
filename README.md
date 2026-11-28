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

| Ação | Atalho |
| --- | --- |
| Selecionar / mover a vista | V / H |
| Caneta / marca-texto / borracha | P / M / E |
| Texto / fluxograma / imagem | T / F / I |
| Encerrar edição de texto | Ctrl+Enter ou clique fora do texto |
| Mover objeto selecionado | Setas, ou Shift+setas para passos maiores |
| Excluir seleção | Delete |
| Desfazer / refazer | Ctrl+Z / Ctrl+Shift+Z |
| Salvar / exportar cópia | Ctrl+S / Ctrl+Shift+S |
| Enquadrar os objetos / ajustar zoom | 0 / + e − |
| Sair da apresentação | Esc |

## Arquivo portátil

Cada imagem pode ocupar até 24 MiB, com até 96 MiB de imagens por quadro.

A extensão **.wbs** identifica um pacote ZIP versionado. O arquivo `board.json` guarda todos os objetos em coordenadas do quadro, o enquadramento, a grade e os vínculos do fluxograma. As imagens originais em PNG, JPEG, WebP ou GIF ficam em `assets/`. O registro compacto `card.json` permite listar título, quantidade de objetos e miniatura sem descompactar todas as imagens.

O pacote inclui os elementos fora da região visível e preserva o zoom escolhido no momento da gravação. No desktop, a gravação usa um arquivo temporário na mesma pasta. Se o arquivo tiver sido alterado externamente desde a abertura, o editor oferece a exportação da versão em uso.

## Executar

Use Node.js 22.13 ou superior. Para o desktop, instale também Rust estável e os [pré-requisitos do Tauri para seu sistema](https://v2.tauri.app/start/prerequisites/).

```sh
npm ci
npm run desktop:dev
```

Para criar um instalador na plataforma correspondente, execute `npm run desktop:build -- --bundles nsis` no Windows ou `npm run desktop:build -- --bundles appimage` no Linux. Os pacotes ficam em `src-tauri/target/release/bundle/`.

Para usar a versão web, execute `npm run dev` e abra o endereço exibido. A opção **Neste navegador** mantém os quadros em IndexedDB, vinculados ao perfil e ao endereço do aplicativo. Navegadores com seletor de diretório também permitem escolher uma pasta física. A exportação e a abertura de arquivos funcionam nos dois modos.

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
