import { describe, it, expect } from "vitest"
import { Effect, Layer, Exit, Duration, Redacted } from "effect"
import { Aead, Kdf, KeyWrap, Digest, Mac, Signature, KeyAgreement, SecureRandom, KeyFormat } from "effect/crypto"
import { Jws, Jwk, Jwks } from "effect/jose"
import { HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"

const enc = new TextEncoder()
const dec = new TextDecoder()
const hex = (u: Uint8Array) => Buffer.from(u).toString("hex")

const CryptoLive = Layer.mergeAll(
  Aead.layerWebCrypto, Kdf.layerWebCrypto, KeyWrap.layerWebCrypto, Digest.layerWebCrypto,
  Mac.layerWebCrypto, Signature.layerWebCrypto, KeyAgreement.layerWebCrypto
).pipe(Layer.provideMerge(SecureRandom.layerWebCrypto))
const run = <A, E>(e: Effect.Effect<A, E, any>) => Effect.runPromise(e.pipe(Effect.provide(CryptoLive)) as Effect.Effect<A, E>)
const runExit = <A, E>(e: Effect.Effect<A, E, any>) => Effect.runPromise(Effect.exit(e.pipe(Effect.provide(CryptoLive))) as Effect.Effect<Exit.Exit<A, E>>)
// CryptoError is one tag; the specific failure lives in error.reason._tag
const tagOf = (x: Exit.Exit<unknown, any>) => (Exit.isFailure(x) ? ((x.cause as any).reasons?.[0]?.error?.reason?._tag ?? "?") : "ok")

describe("SPK-06 keyring primitives", () => {
  for (const algo of [Aead.xchacha20Poly1305, Aead.aes256Gcm]) {
    it(`SPK-06-01: Aead ${algo.name} round trip, AAD binding, nonce handling`, async () => {
      const r = await run(Effect.gen(function* () {
        const aead = yield* Aead.Aead
        const rnd = yield* SecureRandom.SecureRandom
        const key = yield* aead.generateKey(algo)
        const nonce = yield* rnd.randomBytes(algo.nonceLength)
        const aad = enc.encode("tenant=t1;subject=s1;field=email")
        const ct = yield* aead.encrypt(key, enc.encode("alice@example.com"), { nonce, aad })
        const pt = yield* aead.decrypt(key, ct, { nonce, aad })
        const wrongAad = yield* Effect.exit(aead.decrypt(key, ct, { nonce, aad: enc.encode("tenant=t2;subject=s1;field=email") }))
        const noAad = yield* Effect.exit(aead.decrypt(key, ct, { nonce }))
        const badNonce = yield* Effect.exit(aead.encrypt(key, enc.encode("x"), { nonce: nonce.slice(0, 8) }))
        const ct2 = yield* aead.encrypt(key, enc.encode("alice@example.com"), { nonce, aad })
        const tampered = ct.slice(); tampered[0] ^= 1
        const tam = yield* Effect.exit(aead.decrypt(key, tampered, { nonce, aad }))
        return { pt: dec.decode(pt), len: ct.length, wrongAad: tagOf(wrongAad), noAad: tagOf(noAad), badNonce: tagOf(badNonce), tam: tagOf(tam), sameNonceSameCt: hex(ct) === hex(ct2) }
      }))
      expect(r.pt).toBe("alice@example.com")
      expect(r.len).toBe(17 + 16) // ciphertext || 16-byte tag
      expect(r.wrongAad).toBe("DecryptionFailed")
      expect(r.noAad).toBe("DecryptionFailed")
      expect(r.tam).toBe("DecryptionFailed")
      expect(r.badNonce).toBe("InvalidArgument")
      // Nonce reuse is NOT prevented: deterministic ciphertext. Caller owns nonce policy (keyring must generate+store it).
      expect(r.sameNonceSameCt).toBe(true)
    })
  }

  it("SPK-06-02: KeyWrap wraps/unwraps a DEK (AES-KW and RSA-OAEP); Kdf derives per-subject KEK", async () => {
    const r = await run(Effect.gen(function* () {
      const aead = yield* Aead.Aead, kw = yield* KeyWrap.KeyWrap, kdf = yield* Kdf.Kdf, rnd = yield* SecureRandom.SecureRandom
      const dek = yield* aead.generateKey(Aead.xchacha20Poly1305)
      const kek = yield* kw.generateKey(KeyWrap.aes256Kw)
      const wrapped = yield* kw.wrap(kek, dek)
      const back = yield* kw.unwrap(kek, Aead.xchacha20Poly1305, wrapped)
      const nonce = yield* rnd.randomBytes(24)
      const ct = yield* aead.encrypt(dek, enc.encode("secret"), { nonce })
      const pt = yield* aead.decrypt(back as any, ct, { nonce })
      const pair = yield* kw.generateKeyPair(KeyWrap.rsaOaepSha256)
      const w2 = yield* kw.wrap(pair.publicKey, dek)
      const b2 = yield* kw.unwrap(pair.privateKey, Aead.xchacha20Poly1305, w2)
      const other = yield* kw.generateKey(KeyWrap.aes256Kw)
      const bad = yield* Effect.exit(kw.unwrap(other, Aead.xchacha20Poly1305, wrapped))
      // Kdf: HKDF per-subject derivation from a master secret
      const master = yield* rnd.randomBytes(32)
      const d = (s: string) => kdf.derive(Kdf.hkdfSha256, master, { salt: enc.encode("bridger/keyring/v1"), info: enc.encode(s), length: 32 })
      const [a1, a2, b] = [yield* d("subject-A"), yield* d("subject-A"), yield* d("subject-B")]
      const arg = yield* Effect.exit(kdf.derive(Kdf.argon2id(), master, { salt: enc.encode("0123456789abcdef"), length: 32 }))
      return { pt: dec.decode(pt), rsaOk: b2 !== undefined, wrappedLen: wrapped.length, bad: tagOf(bad), det: hex(a1) === hex(a2), distinct: hex(a1) !== hex(b), argon: tagOf(arg) }
    }))
    expect(r.pt).toBe("secret")
    expect(r.rsaOk).toBe(true)
    expect(r.wrappedLen).toBe(40) // 32 + 8 AES-KW overhead
    expect(r.bad).toBeDefined(); expect(r.bad).not.toBe("ok")
    expect(r.det).toBe(true); expect(r.distinct).toBe(true)
    console.log("SPK-06-02 argon2id on node webcrypto layer:", r.argon, "bad-unwrap:", r.bad)
  })

  it("SPK-06-03: rotation (old ciphertext opens with old key id) and crypto-shredding (delete wrapped DEK => unreadable)", async () => {
    // The key id / key store / rotation bookkeeping is Bridger code (KeyStore); this shows the primitives suffice.
    const r = await run(Effect.gen(function* () {
      const aead = yield* Aead.Aead, kw = yield* KeyWrap.KeyWrap, rnd = yield* SecureRandom.SecureRandom
      const kek = yield* kw.generateKey(KeyWrap.aes256Kw)
      const store = new Map<string, Uint8Array>() // keyId -> wrapped DEK (the "KeyStore")
      const mint = (id: string) => Effect.gen(function* () {
        const dek = yield* aead.generateKey(Aead.xchacha20Poly1305)
        store.set(id, yield* kw.wrap(kek, dek)); return dek
      })
      const open = (id: string) => Effect.gen(function* () {
        const w = store.get(id); if (!w) return yield* Effect.fail("KeyShredded" as const)
        return (yield* kw.unwrap(kek, Aead.xchacha20Poly1305, w)) as Aead.Key
      })
      const seal = (id: string, k: Aead.Key, text: string) => Effect.gen(function* () {
        const nonce = yield* rnd.randomBytes(24)
        const ct = yield* aead.encrypt(k, enc.encode(text), { nonce, aad: enc.encode(id) })
        return { id, nonce, ct }
      })
      const unseal = (s: { id: string; nonce: Uint8Array; ct: Uint8Array }) => Effect.gen(function* () {
        const k = yield* open(s.id)
        return dec.decode(yield* aead.decrypt(k, s.ct, { nonce: s.nonce, aad: enc.encode(s.id) }))
      })
      const k1 = yield* mint("subj1#v1"); const old = yield* seal("subj1#v1", k1, "old data")
      const k2 = yield* mint("subj1#v2"); const fresh = yield* seal("subj1#v2", k2, "new data")
      const afterRotate = [yield* unseal(old), yield* unseal(fresh)]
      store.delete("subj1#v1"); store.delete("subj1#v2") // shred
      const shredded = yield* Effect.exit(unseal(old))
      // A leaked plaintext DEK copy is NOT revoked: shredding only works if all copies are wrapped keys.
      return { afterRotate, shredded: Exit.isFailure(shredded) ? JSON.stringify(shredded.cause) : "ok" }
    }))
    expect(r.afterRotate).toEqual(["old data", "new data"])
    expect(r.shredded).toContain("KeyShredded")
  })
})

describe("SPK-06 signatures", () => {
  it("SPK-06-04: Ed25519 signs a bundle digest; tampering and wrong key detected", async () => {
    const r = await run(Effect.gen(function* () {
      const sig = yield* Signature.Signature, dg = yield* Digest.Digest
      const kp = yield* sig.generateKeyPair(Signature.ed25519)
      const other = yield* sig.generateKeyPair(Signature.ed25519)
      const bundle = enc.encode("plugin-bundle-bytes-v1")
      const digest = yield* dg.digest(Digest.sha256, bundle)
      const s = yield* sig.sign(kp.privateKey, digest)
      const ok = yield* sig.verify(kp.publicKey, s, digest)
      const tamperedDigest = yield* dg.digest(Digest.sha256, enc.encode("plugin-bundle-bytes-v2"))
      const tam = yield* sig.verify(kp.publicKey, s, tamperedDigest)
      const wrongKey = yield* sig.verify(other.publicKey, s, digest)
      const pkBytes = yield* Signature.toBytes(kp.publicKey)
      const imported = yield* Signature.publicKey(Signature.ed25519, pkBytes)
      const okImported = yield* sig.verify(imported, s, digest)
      return { ok, tam, wrongKey, okImported, sigLen: s.length, pkLen: pkBytes.length }
    }))
    expect(r).toEqual({ ok: true, tam: false, wrongKey: false, okImported: true, sigLen: 64, pkLen: 32 })
  })

  it("SPK-06-05: N-of-M policy is Bridger code: Signature verifies one signer; aggregator counts distinct trusted signers", async () => {
    const r = await run(Effect.gen(function* () {
      const sig = yield* Signature.Signature
      const mk = () => sig.generateKeyPair(Signature.ed25519)
      const [a, b, c] = [yield* mk(), yield* mk(), yield* mk()]
      const outsider = yield* mk()
      const msg = enc.encode("digest")
      // Bridger-owned: N-of-M aggregator with dedup by key id and a trust set.
      const thresholdVerify = (trusted: Record<string, Signature.PublicKey>, sigs: ReadonlyArray<{ kid: string; sig: Uint8Array }>, n: number) =>
        Effect.gen(function* () {
          const good = new Set<string>()
          for (const s of sigs) {
            const pk = trusted[s.kid]; if (!pk) continue
            if (yield* sig.verify(pk, s.sig, msg)) good.add(s.kid)
          }
          return good.size >= n
        })
      const trusted = { a: a.publicKey, b: b.publicKey, c: c.publicKey }
      const sa = { kid: "a", sig: yield* sig.sign(a.privateKey, msg) }
      const sb = { kid: "b", sig: yield* sig.sign(b.privateKey, msg) }
      const so = { kid: "x", sig: yield* sig.sign(outsider.privateKey, msg) }
      return {
        oneOfThree_needs2: yield* thresholdVerify(trusted, [sa], 2),
        twoDistinct: yield* thresholdVerify(trusted, [sa, sb], 2),
        sameSignerTwice: yield* thresholdVerify(trusted, [sa, sa], 2),
        outsiderIgnored: yield* thresholdVerify(trusted, [sa, so], 2),
        rawSingleVerify: yield* sig.verify(a.publicKey, sa.sig, msg)
      }
    }))
    expect(r).toEqual({ oneOfThree_needs2: false, twoDistinct: true, sameSignerTwice: false, outsiderIgnored: false, rawSingleVerify: true })
  })

  it("SPK-06-06: Jws sign/verify (EdDSA); tamper detected; Jwks.makeRemote caches and honours cooldown (fake HttpClient)", async () => {
    const program = Effect.gen(function* () {
      const mk = Effect.fnUntraced(function* (kid: string) {
        const p = yield* Jwk.generateKeyPair({ algorithm: "EdDSA", kid })
        return { jwk: p.publicKey, pub: yield* Jwk.importPublic(p.publicKey, "EdDSA"), priv: yield* Jwk.importPrivate(p.privateKey, "EdDSA") }
      })
      const kp = yield* mk("k1")
      const pub = kp.jwk
      const token = yield* Jws.sign(enc.encode("manifest"), kp.priv, { kid: "k1" })
      const v = yield* Jws.verify(token, kp.pub)
      const raw = Redacted.value(token)
      const [h, p, s] = raw.split(".")
      const tamperedTok = `${h}.${Buffer.from("evil").toString("base64url")}.${s}`
      const tam = yield* Effect.exit(Jws.verify(tamperedTok, kp.pub))
      // remote JWKS with fake client
      let fetches = 0
      let keys: any[] = [pub]
      const client = HttpClient.make((req) => Effect.sync(() => {
        fetches++
        return HttpClientResponse.fromWeb(req, new Response(JSON.stringify({ keys }), { status: 200, headers: { "content-type": "application/json" } }))
      }))
      const jwks = yield* Jwks.makeRemote({ url: "https://idp.test/jwks", timeToLive: "10 minutes", cooldown: "30 seconds" }).pipe(
        Effect.provideService(HttpClient.HttpClient, client))
      const ok1 = yield* Jws.verifyWithKeySet(token, { algorithms: ["EdDSA"] }).pipe(Effect.provideService(Jwks.Jwks, jwks))
      const ok2 = yield* Jws.verifyWithKeySet(token, { algorithms: ["EdDSA"] }).pipe(Effect.provideService(Jwks.Jwks, jwks))
      const afterTwo = fetches
      // unknown kid -> refetch only after cooldown
      const kp2 = yield* mk("k2")
      const tok2 = yield* Jws.sign(enc.encode("m2"), kp2.priv, { kid: "k2" })
      const miss1 = yield* Effect.exit(Jws.verifyWithKeySet(tok2, { algorithms: ["EdDSA"] }).pipe(Effect.provideService(Jwks.Jwks, jwks)))
      const afterMiss1 = fetches
      keys = [pub, kp2.jwk]
      const miss2 = yield* Effect.exit(Jws.verifyWithKeySet(tok2, { algorithms: ["EdDSA"] }).pipe(Effect.provideService(Jwks.Jwks, jwks)))
      const afterMiss2 = fetches
      yield* TestClock.adjust("31 seconds")
      const hit = yield* Effect.exit(Jws.verifyWithKeySet(tok2, { algorithms: ["EdDSA"] }).pipe(Effect.provideService(Jwks.Jwks, jwks)))
      return { payload: dec.decode(v.payload), tam: Exit.isFailure(tam), ok2: dec.decode(ok2.payload), afterTwo, miss1: Exit.isFailure(miss1), afterMiss1, miss2: Exit.isFailure(miss2), afterMiss2, hit: Exit.isSuccess(hit), final: fetches }
    })
    const r = await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(CryptoLive), Effect.provide(TestClock.layer())) as Effect.Effect<any>)
    console.log("SPK-06-06", JSON.stringify(r))
    expect(r.payload).toBe("manifest")
    expect(r.tam).toBe(true)
    expect(r.afterTwo).toBe(1) // cached
    expect(r.miss1).toBe(true)
    expect(r.miss2).toBe(true) // within cooldown: rotated key not seen yet
    expect(r.afterMiss2).toBe(r.afterMiss1)
    expect(r.hit).toBe(true) // after cooldown it refetches
  })
})

describe("SPK-06 audit chain", () => {
  const H = (s: string | Uint8Array) => Digest.Digest.use((d) => d.digestHex(Digest.sha256, typeof s === "string" ? enc.encode(s) : s))
  const naive = (o: unknown) => JSON.stringify(o)
  // Bridger-owned fix: recursive key-sorted canonical JSON (JCS-like, no float edge cases handled)
  const canon = (o: unknown): string =>
    Array.isArray(o) ? `[${o.map(canon).join(",")}]` :
    o && typeof o === "object" ? `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon((o as any)[k])}`).join(",")}}` : JSON.stringify(o)
  const chain = (entries: unknown[], ser: (o: unknown) => string) => Effect.gen(function* () {
    let h = "0".repeat(64); const out: string[] = []
    for (const e of entries) { h = yield* H(h + ser(e)); out.push(h) }
    return out
  })

  it("SPK-06-07: Digest chain h(n)=H(h(n-1)||entry) detects edit, reorder, deletion of a middle entry; Mac fingerprints", async () => {
    const r = await run(Effect.gen(function* () {
      const e = [{ n: 1, a: "x" }, { n: 2, a: "y" }, { n: 3, a: "z" }]
      const base = yield* chain(e, canon)
      const edited = yield* chain([e[0]!, { n: 2, a: "Y" }, e[2]!], canon)
      const reordered = yield* chain([e[0]!, e[2]!, e[1]!], canon)
      const deleted = yield* chain([e[0]!, e[2]!], canon)
      const truncated = yield* chain(e.slice(0, 2), canon)
      const mac = yield* Mac.Mac
      const key = yield* mac.generateKey(Mac.hmacSha256)
      const fp = yield* mac.sign(key, enc.encode(base[2]!))
      const okFp = yield* mac.verify(key, fp, enc.encode(base[2]!))
      const key2 = yield* mac.generateKey(Mac.hmacSha256)
      const badFp = yield* mac.verify(key2, fp, enc.encode(base[2]!))
      return {
        editDetected: edited[2] !== base[2], editPropagates: edited[1] !== base[1] && edited[2] !== base[2],
        reorder: reordered[2] !== base[2], delete: deleted[1] !== base[1],
        truncationUndetectedByChainAlone: truncated[1] === base[1], okFp, badFp
      }
    }))
    expect(r).toEqual({ editDetected: true, editPropagates: true, reorder: true, delete: true, truncationUndetectedByChainAlone: true, okFp: true, badFp: false })
  })

  it("SPK-06-08: canonical JSON gap: Effect has no canonicalizer; JSON.stringify makes the chain key-order dependent (fails), a Bridger canonicalizer fixes it", async () => {
    const a = { id: 1, actor: "u", at: "t" }
    const b = { at: "t", actor: "u", id: 1 } // same logical entry, different key order
    const hashes = await run(Effect.gen(function* () {
      return { naiveA: (yield* chain([a], naive))[0], naiveB: (yield* chain([b], naive))[0], canA: (yield* chain([a], canon))[0], canB: (yield* chain([b], canon))[0] }
    }))
    // Failing-before: naive hashes differ for logically equal entries => verifier on another host would report tamper.
    expect(hashes.naiveA).not.toBe(hashes.naiveB)
    // Fixed: canonicalization is a Bridger-owned function.
    expect(hashes.canA).toBe(hashes.canB)
    // Also: JSON drops undefined / is lossy for bigint (throws) -> canonical form must be spec'd (JCS RFC 8785).
    expect(() => JSON.stringify({ n: 1n })).toThrow()
  })
})

describe("SPK-06 key agreement", () => {
  it("SPK-06-09: two hosts X25519 + HKDF -> shared KEK -> AES-KW wrap a DEK (D12); no HPKE/authenticated binding, no sender auth", async () => {
    const r = await run(Effect.gen(function* () {
      const ka = yield* KeyAgreement.KeyAgreement, kdf = yield* Kdf.Kdf, kw = yield* KeyWrap.KeyWrap, aead = yield* Aead.Aead, sig = yield* Signature.Signature
      const A = yield* ka.generateKeyPair(KeyAgreement.x25519), B = yield* ka.generateKeyPair(KeyAgreement.x25519)
      const sAB = yield* ka.deriveSharedSecret(A.privateKey, B.publicKey)
      const sBA = yield* ka.deriveSharedSecret(B.privateKey, A.publicKey)
      const info = enc.encode("bridger/federation/dek-wrap/v1|hostA|hostB")
      const kekBytesA = yield* kdf.derive(Kdf.hkdfSha256, sAB, { salt: new Uint8Array(32), info, length: 32 })
      const kekBytesB = yield* kdf.derive(Kdf.hkdfSha256, sBA, { salt: new Uint8Array(32), info, length: 32 })
      const kekA = yield* KeyWrap.key(KeyWrap.aes256Kw, kekBytesA)
      const kekB = yield* KeyWrap.key(KeyWrap.aes256Kw, kekBytesB)
      const dek = yield* aead.generateKey(Aead.xchacha20Poly1305)
      const wrapped = yield* kw.wrap(kekA, dek)
      const got = yield* kw.unwrap(kekB, Aead.xchacha20Poly1305, wrapped)
      const same = hex(yield* Aead.toBytes(dek)) === hex(yield* Aead.toBytes(got as any))
      // MITM: attacker substitutes own public key; nothing in KeyAgreement authenticates the peer key.
      const M = yield* ka.generateKeyPair(KeyAgreement.x25519)
      const sAM = yield* ka.deriveSharedSecret(A.privateKey, M.publicKey)
      const sMA = yield* ka.deriveSharedSecret(M.privateKey, A.publicKey)
      const mitmAgrees = hex(sAM) === hex(sMA)
      // Bridger must bind keys by signing the ephemeral public key with the host's Ed25519 identity.
      const id = yield* sig.generateKeyPair(Signature.ed25519)
      const pubB = yield* KeyAgreement.toBytes(B.publicKey)
      const bind = yield* sig.sign(id.privateKey, pubB)
      const bindOk = yield* sig.verify(id.publicKey, bind, pubB)
      const rsaWrapPath = yield* kw.generateKeyPair(KeyWrap.rsaOaepSha256) // alternative: RSA-OAEP to a published public key
      const w2 = yield* kw.wrap(rsaWrapPath.publicKey, dek)
      return { same, mitmAgrees, bindOk, rsaWrapped: w2.length, hasHpke: Object.keys(KeyAgreement).some((k) => /hpke/i.test(k)) }
    }))
    expect(r.same).toBe(true)
    expect(r.mitmAgrees).toBe(true) // attacker agrees with A: authentication is Bridger's job
    expect(r.bindOk).toBe(true)
    expect(r.hasHpke).toBe(false)
  })
})
