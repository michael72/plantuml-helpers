# plantuml-helpers README

This is a small helper for editing PlantUML files - as a VS Code extension and as a command line tool (`pumlfmt`).

[![codecov](https://codecov.io/gh/michael72/plantuml-helpers/branch/master/graph/badge.svg)](https://codecov.io/gh/michael72/plantuml-helpers)

![Sample](doc/puml-helpers.gif)

## Features

* Changes the arrows in PlantUML diagrams from horizontal to vertical and vice versa. It can also swap the arrow direction along with swapping the content. This is helpful when changing the order in which the elements are drawn.
* Auto-formats whole diagrams (see the [examples](doc/examples.md)).
* Shows a live preview of the diagram at the cursor position, rendered by a PlantUML server.
* Provides PlantUML language support in the editor: syntax highlighting and keyword/snippet completion for `.puml` (and `.plantuml`, `.iuml`, `.pu`, `.wsd`) files as well as inside ` ```plantuml ` / ` ```puml ` code blocks in markdown.
* Renders ` ```plantuml ` / ` ```puml ` code blocks inside VS Code's built-in markdown preview.
* Moves diagrams between markdown and `.puml` files: _Integrate_ inlines the referenced `.puml` sources as fenced blocks, _Extract_ writes fenced blocks to `./plantuml` and links the rendered `.svg` images (see [Diagrams in markdown](#diagrams-in-markdown)).
* Supports PlantUML themes and different rendering servers (public server, local [pumlsrv](https://github.com/michael72/pumlsrv) or a custom URL).
* Formatting is also available on the command line as `pumlfmt`.

## Commands

The available commands (category _PlantUMLHelpers_) are:

* _Auto Format (fix arrow layout)_ - will try to rearrange the currently selected UML diagram according to the following rules:
  * elements with no / less incoming dependencies are moved to the beginning
  * elements with many incoming dependencies are moved to the end
  * elements are ordered by chains
  * inheritance is set to use "up" direction (if not already set to "down")
  * composition is set to use "right" direction (if not already set to "left")

  Supported diagram types are:
  * component + class diagrams
  * sequence diagrams - here the "sorting" is done by declaring the participants and actors in order

* _Reset Arrow Directions to Defaults_ - similar to auto format, however directions may all be changed and directions set by the user are all overridden. Also if one source component points to several other components in the same direction the directions are automatically adjusted to point also up/down or left/right. This may already lead to good enough results.

* _Rotate arrow left_ / _Rotate arrow right_ - rotate the arrow(s) on the current line or selection by 90°.

* _Swap arrow and content_ - reverse the arrow direction and swap the elements on both sides.

* _Show PlantUML Preview_ - opens a live preview of the diagram at the cursor position in a panel beside the editor. The preview updates automatically while typing and has a toolbar with zoom controls and buttons for _Auto Format_ and _Reset Arrow Directions_.

* _Set theme_ - pick a PlantUML theme from the list of themes provided by the configured server. The theme is applied to the preview and to rendered markdown diagrams.

* _Install pumlsrv_ - downloads and installs [pumlsrv](https://github.com/michael72/pumlsrv), a lightweight local PlantUML server (see [Configuration](#configuration)).

* _Integrate diagrams (inline .puml sources)_ - in a markdown file, every image reference to a rendered `.svg` file is replaced by a fenced PlantUML block holding the content of its `.puml` source. The source is the `.puml` file with the same name next to the image, or the file recorded in a `<!-- plantuml-source: ... -->` marker above the image. A marker is written above the block so the next _Extract_ writes back to the same file. An image label that _Extract_ could not derive from the diagram name or file name is recorded in the marker too, so the round-trip keeps the original text. The `.puml` and `.svg` files stay on disk. Run on the active markdown file, or pick a markdown file/folder to process recursively.

* _Extract diagrams (fenced blocks to .puml/.svg)_ - the inverse of _Integrate_: every ` ```plantuml ` / ` ```puml ` fenced block is written to a `.puml` file, rendered with the configured PlantUML server to an `.svg` file next to it, and replaced by an image reference to that render. A marker above the block selects the source file to overwrite; the marker is removed because the rendered `.svg` and the `.puml` share name and folder. New files go to a `plantuml` folder next to the markdown file and are named `<markdown-name>_<NN>[_<diagram-name>].puml` (index starts at `01`).

Commands with key combinations are:

* `Alt+8`: rotate arrow left
* `Alt+9`: swap arrow and content
* `Alt+0`: rotate arrow right
* `Alt+P`: show PlantUML preview

## Language support (highlighting & completion)

PlantUML files (`.puml`, `.plantuml`, `.iuml`, `.pu`, `.wsd`) get syntax
highlighting for diagram markers (`@startuml`/`@enduml`), element types
(`class`, `interface`, `actor`, `component`, …), control keywords, arrows,
comments (`'` and `/' … '/`), strings, colors and preprocessor directives
(`!define`, `!include`, …). The same highlighting is applied inside
` ```plantuml ` / ` ```puml ` fenced code blocks in markdown.

Keyword and snippet completion is available in PlantUML files and inside
PlantUML code blocks in markdown. Start typing (or press `Ctrl+Space`) to get
suggestions for keywords, element types and preprocessor directives; entries
like `startuml`, `note-block`, `if-else`, `alt-block`, `loop-block` and
`package-block` expand into ready-to-fill snippets.

## Markdown preview

PlantUML code blocks (` ```plantuml ` or ` ```puml `) in markdown files are rendered as diagrams directly in VS Code's built-in markdown preview, using the configured PlantUML server and theme.

## Diagrams in markdown

Diagrams in markdown can be either a fenced PlantUML block or an image that
was rendered from a `.puml` file. The two commands switch between the two
representations and keep the diagram source in a file:

* _Integrate diagrams_ turns an image such as
  `![overview](plantuml/readme_01_overview.svg)` into a fenced
  ` ```plantuml ` block containing the content of
  `plantuml/readme_01_overview.puml`. A marker line above the block records
  the source file:

  ````markdown
  <!-- plantuml-source: plantuml/readme_01_overview.puml -->
  ```plantuml
  @startuml overview
  A -> B
  @enduml
  ```
  ````

* _Extract diagrams_ turns the block back into the image. It writes the block
  to the `.puml` file named in the marker (or, without a marker, to a new file
  in the `plantuml` folder), renders it with the configured PlantUML server to
  `plantuml/readme_01_overview.svg`, and replaces the block and marker with the
  image reference:

  ````markdown
  ![overview](plantuml/readme_01_overview.svg)
  ````

  The image needs no marker: its source is the `.puml` file with the same name
  and folder, so the next _Integrate_ finds it directly.

The image text is restored from the marker when present; otherwise it is
derived from the diagram's `@startuml <name>` or the `.puml` file name. So an
image keeps its own text through a round-trip:

````markdown
![My First Example - with some text](example.svg)
````

integrates to

````markdown
<!-- plantuml-source: example.puml label="My First Example - with some text" -->
```plantuml
@startuml
title Some title text
@enduml
```
````

and extracts back to the original image reference. The `label` is only written
when _Extract_ could not derive that text again, so `![overview]` above needs no
label.

New diagram files are named
`<markdown-name>_<two-digit-index>[_<diagram-name>].puml`, where the index
counts the PlantUML blocks in the document starting at `01` and the optional
name comes from `@startuml <name>`. The `.puml` and `.svg` files are never
deleted, so you can switch a diagram between source and render as often as
needed and re-extracting overwrites the same files.

Only image references (not plain links) are integrated, and an image must be
alone on its line. References inside code blocks and remote URLs are ignored.
Image and marker targets must stay inside the markdown file's folder.

## Configuration

The extension can be configured via the following settings (_PlantUML Helpers_ section):

* `plantumlHelpers.serverType` - which PlantUML server to use for rendering:
  * _PlantUML Server_ (default): the public server at plantuml.com
  * _Local pumlsrv_: a local [pumlsrv](https://github.com/michael72/pumlsrv) instance managed by the extension - the first render will prompt to install it if not present
  * _Other_: a custom server given by `plantumlHelpers.serverUrl`
* `plantumlHelpers.serverUrl` - custom PlantUML server URL (default `http://localhost:8080/plantuml`, only used when `serverType` is _Other_)
* `plantumlHelpers.renderMethod` - `get` (default) encodes the diagram in the URL, `post` sends it as plain text in the request body. When using _Local pumlsrv_, post with deflate compression is always used.
* `plantumlHelpers.theme` - the PlantUML theme used for rendering; best set with the _Set theme_ command.

## Command line interface (`pumlfmt`)

The _Auto Format_ and _Reset Arrow Directions_ commands are also available outside of
VS Code as the `pumlfmt` CLI. It works on plain PlantUML files
(`.puml`, `.plantuml`, `.iuml`, `.pu`, `.wsd`) as well as on markdown files
(`.md`, `.markdown`), where all ```` ```plantuml ````/```` ```puml ````
code blocks are formatted. Files are modified in place.

```sh
pumlfmt diagram.puml       # Auto Format (fix arrow layout)
pumlfmt --reset README.md  # Reset arrow directions to defaults
pumlfmt --check *.puml     # exit code 1 if a file would change (for CI)
```

The diagram commands are available as subcommands. They accept markdown files
as well as directories (searched recursively for markdown files):

```sh
pumlfmt integrate README.md   # images -> fenced PlantUML blocks (inline sources)
pumlfmt integrate docs/       # same, for all markdown files below docs/
pumlfmt extract README.md     # fenced blocks -> plantuml/*.puml + *.svg
pumlfmt extract --dir diagrams README.md  # use another diagrams folder
pumlfmt extract --server http://localhost:8080/plantuml docs/
pumlfmt extract --check docs/ # exit code 1 if something would change
```

`extract` renders with `https://www.plantuml.com/plantuml` by default; use
`--server <url>` for another PlantUML server and `--get` when the diagram
should be sent in the URL instead of a POST body. New diagrams are written to
`plantuml/` next to the markdown file; `--dir <folder>` changes that folder.
`integrate` never deletes the `.puml` or `.svg` files it inlines.

Run `pumlfmt --help` for all options.

### Installation (Linux / macOS)

Requires Node.js >= 20. Either run the install script from a checkout:

```sh
./install.sh
```

or download and run it directly (clones the sources to `~/.local/share/pumlfmt`):

```sh
curl -fsSL https://raw.githubusercontent.com/michael72/plantuml-helpers/master/install.sh | bash
```

The script builds the CLI and places a `pumlfmt` launcher in
`/usr/local/bin` (if writable, e.g. as root in a Docker container) or
`~/.local/bin` otherwise. The target directory can be overridden with the
`BIN_DIR` environment variable, the source/build directory with `PUMLFMT_HOME`.

Alternatively `npm install -g` from a checkout also installs the `pumlfmt` binary.

## Examples

See [doc/examples.md](doc/examples.md) for before/after examples of the auto formatting.

**Enjoy!**
