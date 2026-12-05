# Sample Supernote files

Real notebooks, for the reader's tests. They come from
[philips/supernote-typescript](https://github.com/philips/supernote-typescript) (`tests/input/`,
Apache License 2.0; a copy of the licence is in `../LICENSE-APACHE`), unchanged:

| File | What it covers |
|---|---|
| `blank-a6x-3.26.40-two-pages.note` | two empty pages on a plain white template, whose stored background is the short form |
| `test-a5x-20220011-old-pen-ids.note` | an older file version (20220011), with its own colour codes, a ruled template, keywords and titles |
| `line-n5-20260016-ruler-tool.note` | the newest file version (20260016) and the larger A5 X2 screen; its last page is empty |

The values the tests expect (each page's fingerprint, and a hash of its picture) are what
supernotelib 0.7.3 gave for these files when Freehand still read pages with it.

`sample.ts` builds small made-up files for the cases these don't cover. Nothing here ships in the
npm package.
