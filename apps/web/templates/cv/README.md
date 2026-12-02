# CV templates

Two resume templates, each split into three concerns: structure (the template),
data (an external JSON source) and theme (a DESIGN.md kit).

| File                             | What it is                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `cv-onepage.canvakit.html`       | One-page sidebar resume. Layout knobs: `projectsInSidebar`, `highlightsStatsStyle`; optional `photo` variable |
| `cv.canvakit.html`               | Classic resume with three density tiers (`compact` variable)                                                  |
| `sample.content.json`            | Default data of the one-page template (a fictional person)                                                    |
| `sample.{en,fr}.onepage.cv.json` | Same person, per language, one-page shape                                                                     |
| `sample.{en,fr}.cv.json`         | Same person, shape of `cv.canvakit.html`                                                                      |
| `sample.design.md`               | Default theme of the one-page template                                                                        |
| `assets/sample-photo.png`        | Placeholder photo                                                                                             |

Render with the CLI (`@canvakit/cli`):

```bash
canvakit export cv-onepage.canvakit.html --plain -o out/cv.pdf
canvakit export cv-onepage.canvakit.html --plain --data sample.fr.onepage.cv.json --photo assets/sample-photo.png -o out/cv-fr.pdf
canvakit export cv.canvakit.html --plain --var compact=1 --data sample.en.cv.json -o out/cv-2p.pdf
canvakit export cv-onepage.canvakit.html --plain --design dk:atelier -o out/cv-atelier.pdf
```

`--data` swaps the content, `--design` the theme (a built-in `dk:` preset or a
DESIGN.md file), `--scale` shrinks the print to fit one page. The
`@canvakit/plugin-cv` plugin renders the same template through the
generate/refine loop.
