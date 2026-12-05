# Where this reader comes from

`format.ts` and `notebook.ts` follow [supernotelib](https://github.com/jya-dev/supernote-tool) 0.7.3,
Copyright (c) 2020 jya, licensed under the Apache License, Version 2.0 (`LICENSE-APACHE`, beside this
file). They are a TypeScript rewrite of the parts Freehand uses: the file's layout, the run-length
decoder with its colour codes, how a page's layers are laid over each other, how the device's
handwriting recognition is read, where headings, keywords and links are recorded, and reading a
file newer than it knows the same way as the newest it does (supernotelib's "loose" policy).
`write.ts` lays a new notebook out the way supernotelib's `reconstruct` lays one out again. Freehand read Supernote files with supernotelib itself before
this reader, and the reader is checked against its output.

The sample notebooks in `fixtures/` come from
[supernote-typescript](https://github.com/philips/supernote-typescript), also Apache-2.0.
