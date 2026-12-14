# Who asks, how operators combine, and what survives a rewrite?

Read these two lines aloud. Maya observes a question about remembering rain.

```spw
maya@cut[rough]{?remember{rain}}
maya@{remember{rain}?}[rough]
```

In the first line, Maya names the act of observing `cut`. In the second, the act has no label, the mode frame moves after the body, and the question mark flips from prefix to postfix. Which words still play the same linguistic part?

## First-class quotation: `$[form]{…}` + `.[…]`

Put one expression inside `$[form]{…}` and project a linguistic role with `.[…]`. Quotation is part of the language itself — neither `spw inspect form` nor runtime evaluation executes the quoted expression.

```sh
spw inspect form --text '.[body.word]{$[form]{maya@cut[rough]{?remember{rain}}}}'
spw inspect form --text '.[body.word]{$[form]{maya@{remember{rain}?}[rough]}}'
```

Both return `remember` (with its authored UTF-16 range in `inspectForm`, and the identical `'remember'` value in `interpretSeed` / `runSpw`). Canonical reader names and AST bound names both address the four brace slots:

| Canonical role | Structural alias | First line | Second line |
|---|---|---|---|
| `observer` (`left`) | `observer` | `maya` | `maya` |
| `label` | `label` | `cut` | missing |
| `mode` | `frame` | `[rough]` | `[rough]` |
| `body.word` | `body.name` | `remember` | `remember` |
| `body.mark` | `body.operator` | `?` | `?` |
| `body.fixity` | `body.fixity` | `prefix` | `postfix` |
| `body.label` | `body.label` | `remember` | missing |
| `body.subject` | `body.subject` | missing | `remember` |
| `body.body.word` | `body.body.name` | `rain` | `rain` |

Use `word` (or `name`) to follow the lexical word across a change of fixity or across multi-operator chains (`~!remember{rain}` vs `remember{rain}~!`). Use `label`, `subject`, and `fixity` to test a specific grammatical placement. Descending through a multi-expression body such as `.[body.word]{$[form]{maya@cut{rain; sun}}}` reports `ambiguous` rather than picking `rain` silently.

## Asking a question inside a scene

Maya observes the sun. The scene contains a question about remembering rain. Change just the selector to walk from the scene to its question and then to the word inside that question.

```spw
.[scene]{$[form]{maya@cut(?remember{rain}){sun}}}
.[scene.mark]{$[form]{maya@cut(?remember{rain}){sun}}}
.[scene.body.word]{$[form]{maya@cut(?remember{rain}){sun}}}
```

The three answers are `(?remember{rain})`, `?` and `rain`. The outer `body.word` still selects `sun`. Replacing `scene` with `scope` gives the same answers. In `?remember(dawn){rain}`, the condition occupies the scene, so `scene.word` selects `dawn`. In `remember{rain}?`, both `subject` and `subject.word` select `remember`.

A scene such as `(rain; sun)` has two roots. Selecting the scene returns both together with the parentheses. Asking for `scene.word` gives `ambiguous` and both ranges in inspection. Runtime dot access returns `undefined` because there is no unique word.

For tools, a quoted record carries `quotation: "spw.form/1"`. Follow roles such as `subject.mark` for the grammatical reading. The `args` array contains structural ONF nodes, so use `.[path: "args.0.frames.value"]{$[form]{remember{rain}?}}` for the underlying identifier. Quote numeric paths and use whole decimal indices. Runtime records expose the scene interior as `sceneForm` and a scalar subject's interior as `subjectForm`.

## Symmetric operator chains and non-commutative staging

Glued operator runs bind nearest the operand first on both sides:

- **Prefix (`XYoperand`)**: right-to-left — `~!{=rain{1}}` parses as `~(!({=rain{1}}))` and holds the action unwritten (`0` register writes).
- **Postfix (`operandXY`)**: left-to-right — `{=rain{1}}~!` parses as `!(~({=rain{1}}))`, priming and then actualizing (`1` register write, value `1`).
- **Non-commutative pairs**:
  - `!~{=rain{1}}` actualizes a deferred potential now (`1` write), while `~!{=rain{1}}` defers the action (`0` writes).
  - `*~{=rain{1}}` actualizes and commits to the focus register immediately, while `~*{=rain{1}}` defers the commit (`0` writes).
  - `?(false){=rain{1}}` skips its branch (`0` writes); `?(true){=rain{1}}` runs it (`1` write).
  - `%$` measures the store's write activity (`$`), distinguishing store activity from value magnitude (`%`) after `=rain{0}`.

## Perspectives

In `boon maya@cut[=other{0}]{=rain{1}}(=outside{2})<cut>`, the tight left identifier supplies the observer, the optional label names the act, and each of the four brace slots (`mode`, `body`, `scene`, `concept`) may appear once in any order. Value projection evaluates only the body while preserving `valence`, `label`, and `couplingMode` in `@`'s register metadata and recording omitted context slots. Keep a space in `maya @cut[rough]` or omit slots in `maya@cut` when the reference should remain independent.

## Follow an input through a chain

The arrow supplies a missing operand. Start with the act nearest the input. These three spellings each write once and return `rain`.

```spw
=seed{rain} -> ~ -> !
=seed{rain} -> !~
{=seed{rain}}~!
```

Read the first line from left to right. Hold the assignment, then force it. In the second line, the incoming assignment fills the innermost open act of `!~`. Reverse those marks to `~!` and the action stays suspended. A filled act such as `rain -> !{sun}` keeps its own operand and returns `sun`. Both sides of such a closed transform still run in order.

Use separate arrows when the glued spelling already belongs to the lexer. For example, `rain -> = -> !` applies assignment and force. The token `!=` keeps its comparison meaning. The other fused pairs in the twelve-mark matrix are `==`, `~#` and `..`.

### Share a result

```spw
=echo{rain} -> !{_ .. _}
```

The first `_` requests the input. The second reads the same result. The output is `["rain","rain"]` and the focus register records one write. An inner arrow binds its own right-hand holes. A quoted hole stays a hole. The `_` in a label such as `?_temperature` remains part of that name.

### Choose which work runs

```spw
false -> ?{=skip{storm}} | =choose{sun}
=seed{rain} -> ?(false){_} | sun
```

Both return `sun`. The first writes once, in the fallback. The second writes nothing because the failed condition never requests the input. With an open question, the incoming value is the condition. An explicit condition supplies its own test. A successful test still allows the branch to return a false value, which can trigger the fallback.

Connectors group from the left. In `~{=x{1}} | ~{=y{2}} -> !`, the choice selects the first suspension. Only then does `!` force it. A skipped branch produces no runtime evaluation trace.

### Ask about a chain before it runs

```spw
=silent{1} -> ~ -> ! -> $[form] -> .[left.right.mark]
```

This returns `~` with zero writes. The quotation encloses the preceding chain. Its outermost arrow has `!` on the right and `=silent{1} -> ~` on the left. The right mark of that left side is `~`. Change the path to `left.left.word` for `silent` or `fixity` for `infix`. Inspection returns the original UTF-16 range. The runtime returns the selected value.

```sh
npm run spw -- inspect form --text '=silent{1} -> ~ -> ! -> $[form] -> .[left.right.mark]'
```

Run [all six examples](../examples/spw/operator-flow.spw) from the workbench root.

```sh
node --import tsx --input-type=module -e '
  import { readFileSync } from "node:fs"
  import { runSpw } from "@spwashi/spw-runtime"
  const result = runSpw(readFileSync("docs/examples/spw/operator-flow.spw", "utf8"))
  console.log(result.runtime.value)
'
```

Expect `["rain", "sun", ["rain", "rain"], "maya", "remember", "~"]` and three focus writes. The observation records a separate write to `@`.
