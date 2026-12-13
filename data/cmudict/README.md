# CMUdict source and licensing

`cmudict.dict` is the vendored CMUdict pronunciation source used to generate
the local rhyme database and versioned pronunciation asset.

The CMUdict license and attribution are preserved in [`LICENSE`](./LICENSE).
The deployed static pronunciation asset also includes the same notice at
`/rhyme-db/cmudict-license.txt`.

Run `npm run build:rhyme-db` to regenerate the assets from this source.
