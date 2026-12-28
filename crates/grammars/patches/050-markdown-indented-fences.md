# Markdown: enter a fence after one to three spaces

Local change to the Markdown definition shipped with bat 0.26.1.
At the start of a document or after a blank line, only a non-space character could start the paragraph that recognizes fences.
With two spaces before the opening ` ```ts `, the body could miss `source.ts` and the closing delimiter could start a new block.
The following heading then lost `markup.heading.1.markdown`.

At the top level, enter `fenced-code-block` directly for one to three spaces followed by a valid opening fence.
As in `list-paragraph`, the temporary context ends when the embedded language or plain-text fallback releases the closing fence.
Starting a paragraph instead would keep the next line inside it: `2. Second` would lose `markup.list.numbered.markdown`,
and a four-space `~~~ts` could turn the next heading into TypeScript.

The existing opening rule rejects short runs and inline closers. Four spaces still introduce `markup.raw.block.markdown`.
Unindented fences, ordinary paragraphs and lists retain their own entry rules.

Remove the patch when upstream handles indented fences and returns to top-level Markdown at the closer.
Rerun the [Markdown scope tests](../../occipital/tests/source/semantic_engine.rs) with known and unknown labels,
mixed body and closing indentation, non-fences, indented code and lists.
