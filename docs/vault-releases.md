# Vault releases

A HiveTrade member vault runs a sealed image: one fixed build of HiveTrade's
vault program. The machine it runs on measures that build, and the vault
proves which build it runs with a signed attestation that carries the
measurements. HiveTrade's web page connects a member to a vault only when those
measurements equal the ones of an image on HiveTrade's approved list.

That list lives in HiveTrade's own code, which is not public, so a change to it
would show nowhere outside. [`vault-releases.jsonl`](../vault-releases.jsonl)
publishes the same list here, in a public repository: one line per approved
image, and one signed git tag per line. Lines are only ever added. An edited or
removed line shows in this repository's history, and a tag cannot be moved
without a new signature.

## The file

One JSON object per line, in the order HiveTrade published the images. Every
line has these fields, in this order:

| Field | Meaning |
|---|---|
| `tag` | The name of the line's signed tag: `vault/<environment>/<first 12 characters of pcr0>`. |
| `environment` | `production` (app.hivetrade.com) or `dev` (dev.hivetrade.com). Each one accepts only its own images. |
| `date` | The day HiveTrade published the image, as `YYYY-MM-DD`. |
| `sourceCommit` | The commit of HiveTrade's code the image was built from (40 hex characters). |
| `pcr0`, `pcr1`, `pcr2` | The image's three measurements, each 96 lower-case hex characters: the whole image file, its kernel and boot stage, and the application inside it. The page needs all three to match. |
| `pageSha256` | The SHA-256 (64 hex characters) of a fixed build of the page that connects members to this image, or `null` when none was recorded. |
| `pageSha256Note` | Only when `pageSha256` is `null`: the reason, in words. |

The lines for the images published before this file existed (from 2026-11-19)
were added together in one commit, each with its original date.

## Why `pageSha256` is null

The measurements show which program holds a member's key. The other half of
the connection is the page that checks them and seals the key: HiveTrade's web
page. `pageSha256` is there to pin that page: the hash of a fixed page build
published beside the image, which anyone could compare with the page they
loaded.

No fixed page build has been published beside any image yet. Every line so far
says so: `pageSha256` is `null`, and `pageSha256Note` gives the reason, rather
than a hash nobody could check. Until a line carries a page hash, the file
shows which images HiveTrade approved, but not that the page a member loaded is
the one that made this check. Once fixed page builds are published, new lines
carry their hash. Existing lines are never rewritten.

## Signed tags

Each line gets a signed, annotated git tag named by its `tag` field. The tag
points at the commit that added the line, and its message is the line itself,
character for character. Editing the line would break the match with its tag.
Moving a tag needs a new signature, and git refuses to replace a tag you have
already fetched (`would clobber existing tag`).

The tags are made once the lines are on `main`, with the signing key below.
Until a line's tag is published, that line is not yet covered by a signature.

## The signing key

The tags are signed with an SSH key of HiveTrade's owner, held on a hardware
security key (an `sk-ssh-ed25519` key: each signature needs a touch on the
device). Its public line is in [`allowed_signers`](../allowed_signers), at the
top of this repository. Its fingerprint is:

```
SHA256:DyW2sBdI1XsBa+6Qylpryouvu0Sz1MDUioPCvmZ9vKo
```

Anyone who can change this repository could change that file too. Keep your own
copy of the key line once you have it: `git log -p -- allowed_signers` shows
every change to the file.

## Verify a line

You need git 2.34 or later and a clone of this repository.

1. Fetch the tags: `git fetch --tags origin`.
2. Tell git which keys may sign, once per clone, from the clone's top folder:

   ```sh
   git config gpg.ssh.allowedSignersFile "$PWD/allowed_signers"
   ```

   Or point it at your own copy of the key line.
3. Verify the tag of the line you want to check:

   ```sh
   git tag -v vault/production/03f5ac42cfe9
   ```

   Git prints the tag, then `Good "git" signature for ...` when a key in the
   file made the signature. The tag's message must equal that line of
   `vault-releases.jsonl`, character for character.
4. Check the history: `git log -p -- vault-releases.jsonl` shows only added
   lines.
