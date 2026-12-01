# Source evidence: apple-design

Reviewed 2026-11-09 (Asia/Saigon), extended 2026-12-01. Local package version
1.1.0; adoption mode **ADAPTED**. This records source and static review, not
runtime efficacy.

## Decision and file scope

Adopted at the owner's request for interface design work on the React Native app.
The upstream instructions are kept as written. Edits are limited to: LF line endings,
portable frontmatter (license and string metadata), a pointer to this file, and
no further structural change
Local files: `SKILL.md` and this reference.
Upstream files reviewed: SKILL.md. No executable resources, hooks, agent metadata,
symlinks or binaries are installed. Web-oriented examples remain in the text; apply
them through the project's React Native equivalents.

## Liquid Glass addition

Version 1.1.0 adds `references/liquid-glass.md` and one pointer paragraph in
`SKILL.md`, at the owner's request on 2026-12-01. The reference is written for this
repository and restates parameters and behavior observed in
[0kzh/glisse](https://github.com/0kzh/glisse/tree/a692109f74b993beedf9168ed447d4084237d1dd)
revision `a692109f74b993beedf9168ed447d4084237d1dd` (committed 2026-12-01T05:52:12Z),
maintainer Kelvin Zhang, MIT, and in its documentation site. The project press-pull
function follows the formula in that revision.

The review was selective: `src/internal/spring.ts`, `src/internal/press.ts` (first
part), the glass and accessibility rules of its agent skill, parts of
`src/styles.css` and the spring calls in its menu sources. The library, its skill
and its install commands were not installed or executed, and no dependency was
added. Glisse is not an Apple source. The earlier upstream skill text and its
review below are unchanged.

## Immutable upstream evidence

- [emilkowalski/skills: skills/apple-design](https://github.com/emilkowalski/skills/tree/715c1807e08c497cfd1dc4feb450a2a3300ef2a9/skills/apple-design)
  revision `715c1807e08c497cfd1dc4feb450a2a3300ef2a9` (committed 2026-11-09T12:07:26Z), maintainer Emil Kowalski, MIT.
  The revision identifies content; no independent signature audit is claimed.

The whole repository tree at that revision was inventoried: only Markdown files plus
a zero-byte file named `.pl` that is not installed. The selected files were searched for
download-and-execute, credential, telemetry and hidden-instruction patterns. Findings:
text recommends `npx expo install` and links to public documentation; nothing is
executed by the package, and install commands remain subject to the root policy.
The upstream "Initial Response" greeting is retained and applies only when the skill
is invoked with no question.

## Update and recovery

Compare the pinned revision with the new one, re-inspect every changed file and
notices, then refresh `npm run check:skills`. Restore the previous package diff from Git
for recovery without touching unrelated skills.

## Legal notices

```text
MIT License

Copyright (c) 2026 Emil Kowalski

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

MIT License

Copyright (c) 2026 Kelvin Zhang

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
