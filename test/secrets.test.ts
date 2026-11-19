import assert from "node:assert/strict";
import { test } from "node:test";
import { redactSecrets, restoreSecrets } from "../shared/secrets.ts";

const note = [
  "Konto bankowe",
  "hasło: Tajne123!",
  "**PIN:** 4821",
  `token = ghp_${"abcdefghijklmnopqrstuvwxyz0123456789"}`,
  "Karta 4111 1111 1111 1111",
  "IBAN PL61 1090 1014 0000 0712 1981 2874",
  "PESEL 44051401359",
  "https://user:pass1234@example.com/x",
  "Authorization: Bearer abcdefghijklmnop1234",
  `sk-ant-${"api03-xxxxxxxxxxxxxxxxxxxxxxxxxxxx"}`,
].join("\n");

test("secrets are replaced and their labels kept", () => {
  const out = redactSecrets(note);
  for (const secret of ["Tajne123!", "4821", "ghp_", "4111 1111", "PL61", "44051401359", "pass1234", "abcdefghijklmnop1234", "sk-ant"]) {
    assert.ok(!out.includes(secret), `${secret} leaked:\n${out}`);
  }
  assert.match(out, /^hasło: ⟦sekret-[0-9a-f]{8}⟧$/m);
  assert.match(out, /^\*\*PIN:\*\* ⟦sekret-[0-9a-f]{8}⟧$/m);
  assert.match(out, /^https:\/\/user:⟦sekret-[0-9a-f]{8}⟧@example\.com\/x$/m);
});

test("ordinary numbers and words stay visible", () => {
  const text = "Telefon 600 700 800\nKod pocztowy 00-001, rok 2026, numer 12345678901\nToken w notatce o tokenach: nie ma\nPin: 12";
  assert.equal(redactSecrets(text), text);
});

test("placeholders written back by an agent restore the original secrets", () => {
  const redacted = redactSecrets(note);
  assert.equal(redactSecrets(note), redacted);
  assert.equal(restoreSecrets(`${redacted}\nnowa linia`, note), `${note}\nnowa linia`);
  assert.equal(restoreSecrets("bez sekretów", note), "bez sekretów");
  assert.equal(restoreSecrets("⟦sekret-00000000⟧", note), null);
});
