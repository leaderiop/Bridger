# 10 — Where are AI coding agents most productive and reliable: greenfield, brownfield, or bounded-against-a-contract?

Date of research: 2026-12-06. Analyst stance: skeptical. Companion to `docs/strategy/research/04-ai-thesis.md`. I don't repeat that report's evidence (METR RCT, DORA, MIT/Wharton 100k devs, Veracode, ImpossibleBench). I cite it as **[04]**.

**Labels**
- **VERIFIED**: I read the study, benchmark paper or primary page (abstract, HTML or primary blog) myself.
- **REPORTED**: press, secondary summaries, vendor or forum data, or aggregator leaderboards I could not check against a primary source.
- **OPINION**: a named person's or firm's argument, or my own inference (marked "analyst").

**Method caveat:** A small model fetched the pages and summarised them for me, so figures from tables and charts are only as good as that extraction. Leaderboard numbers in late 2026 conflict badly across aggregators: Scale's standardised harness gives very different numbers from vendor scaffolds. I used Scale's own page where I could.

---

## 0. Bottom line (ranked)

| Mode | Raw productivity (output per hour) | Reliability (correct, mergeable, secure) | Evidence strength |
|---|---|---|---|
| **(c) Bounded piece against a defined contract + executable tests/oracle** | High | **Highest.** Benchmarks with a contract and sealed acceptance tests show frontier agents solving most tasks, and failures are near misses | Medium. Few head-to-head controlled comparisons. Several strong case studies plus a 2026 benchmark (Zero2Repo) and an ablation (ORACLE-SWE) |
| **(a) Greenfield, small and simple** | **Highest** (+30–40% net in the Stanford Git data; App Store submissions about doubled) | Low to medium. Whole-repo-from-NL benchmarks reach about 27–40%. 91% of audited vibe-coded apps had a vulnerability | Medium-strong |
| **(a′) Greenfield, large or complex with no contract** | Medium (+10–15%) | Low. Cross-file consistency and architecture are the dominant failure causes | Medium |
| **(b) Brownfield, complex** | **Lowest** (0–10%, sometimes negative) | Lowest. Scores fall on private repos and with more files touched. About half of test-passing PRs would not be merged | Strong (several independent sources) |

**Analyst synthesis:** greenfield versus brownfield is the wrong axis. The variable that predicts agent reliability most consistently is **whether the task arrives with a small context, a fixed interface, and an executable oracle the agent cannot edit**. Greenfield work tends to have small context, so it looks good. Brownfield work tends to have a large, implicit context and weak oracles, so it looks bad. Bounded contract work has the right properties *by construction*. The best single piece of evidence: when a from-scratch build is given a PRD, an interface contract and sealed acceptance tests (Zero2Repo, Oct 2026), the top agent solves 15 of 17 tasks. When the same kind of build is given only a natural-language document (NL2Repo, ProjDevBench), the top agents pass about 27–40%. (This compares *different* benchmarks, not a controlled ablation; see §2c.)

---

## 1. Greenfield vs brownfield × complexity: the Stanford (Denisov-Blanch) data

**Source and method (VERIFIED from the official talk page; no peer-reviewed paper).** Yegor Denisov-Blanch (Stanford Software Engineering Productivity group) presented "Does AI Actually Boost Developer Productivity? (100k Devs Study)" at AI Engineer World's Fair 2025 (page dated 2025-07-23). Method: **Git history, not surveys.** A model trained to mimic a panel of 10–15 expert reviewers scores each commit for delivered functionality. Rework (edits to recently written code) is separated from new functionality. Sample: 100k+ engineers at 600+ companies, mostly private repos. The greenfield/brownfield matrix comes from a **136-team, 27-company subset**. https://www.ai.engineer/talks/tbDDYKRFjhk-ai-developer-productivity

| | Low complexity | High complexity |
|---|---|---|
| **Greenfield** | **+30–40%** | +10–15% |
| **Brownfield** | +15–20% | **0–10%** (sometimes slower) |

Language popularity (VERIFIED, same page): popular languages (Python, Java, JS, TS) gave about **+20%** on simple and **+10–15%** on complex tasks. Niche languages (COBOL, Haskell, Elixir) are less reliable, and complex tasks "can become slower". Secondary write-ups (innoq, 2026-03-31; markusharrer.de, 2026-02-18) read the charts as niche/simple **0–5%** and niche/complex **as low as −5%** (REPORTED). Note: both blogs describe the data as "perceived/survey". The primary talk says Git-based measurement, and I trust the primary.
https://www.innoq.com/en/blog/2026/03/ueber-ai-einsatz-in-verschiedenen-coding-situationen/ ; https://markusharrer.de/blog/2026/02/18/ai-productivity-gains-in-different-situations/

Other figures from the same talk (VERIFIED):
- Gross output +30–40%, but **net ~15–20% after rework**. The distribution reaches as low as −20%.
- **Codebase size:** an *illustrative* curve shows gains falling from 1k LOC to 10M LOC. The talk **labels it a hypothesis, not a measurement**, and attributes it to effective-context limits, noise and dependencies.
- Context: the talk cites NoLiMa, where one model's performance fell from about 90% to 50% between 1k and 32k tokens.
- Self-assessment: developers misjudged their own productivity by about 30 percentile points.

**Follow-ups (REPORTED).** The Nov 2025 AI Engineer Code Summit talk ("Can you prove AI ROI… 120k devs") reportedly says the gap between AI-using and non-AI teams widened from 4.8% to 19% over two years, and that clean codebases benefit most while messy ones degrade ("AI use degrades cleanliness"). https://labs.thefocus.ai/reports/aiecode-2025-11/article/roi-reality-check.md . One secondary page gives a "median 10%" figure over 46 matched team pairs, at low reliability. **I found no 2026 peer-reviewed follow-up.** An htek.dev commentary (2026-02-14) cites arXiv 2409.15152 and expert-model correlations of r≈0.82/0.86 (REPORTED). https://htek.dev/articles/stanford-study-ai-roi-in-engineering

**Related causal evidence (VERIFIED, abstract):** Agarwal, He and Vasilescu (CMU), MSR '26, arXiv 2601.13597 (Jan 2026). A staggered diff-in-diff on the AIDev dataset found velocity gains from autonomous agents are **large but front-loaded, and only when the agent is the project's first AI tool**. Static-analysis warnings rose about **18%** and cognitive complexity about **39%**, which the authors read as persistent agent-induced technical debt. https://arxiv.org/abs/2601.13597

**Related (REPORTED, conference talk):** Adam Tornhill (CodeScene), GOTO Copenhagen, InfoQ 2026-11-19. Over 1,000+ OSS projects, AI-assisted velocity gains were "fully canceled after two months" by rising complexity. In unhealthy code, an agent fixes about 50% of code-health issues at best. **Healthy code needs 40–45% fewer tokens.** https://infoq.com/news/2026/11/healthy-code-ai-tokens . The peer-reviewed basis is Borg, Hagatulah, Tornhill and Söderberg, FORGE 2026, arXiv 2601.02200 (VERIFIED, abstract): over 5,000 Python files, LLM refactorings broke code significantly less often in "Healthy" CodeHealth (≥9), with a reported **15–30% risk reduction**. CodeHealth predicted break risk better than perplexity or SLOC. https://arxiv.org/abs/2601.02200

---

## 2. Benchmarks by mode (state as of late 2026)

### 2a. From scratch (greenfield)

| Benchmark | Setup | Result | Label |
|---|---|---|---|
| **Commit0** (Cohere/Cornell, ICLR 2025) | Rebuild 54 Python libraries from spec + unit tests | 2024 models: about 17% of unit tests on easier libs, 6% on harder ones. Test feedback raised it to about 26%. Third-party summary: best ~29% (lite), ~6% (full). Old models, and no 2026 rerun found. https://arxiv.org/abs/2412.01769 | VERIFIED (paper), dated |
| **NL2Repo-Bench** (arXiv 2512.12730 v2, Jan 2026; ICML 2026) | 104 tasks. One NL requirements doc (~18.8k tokens) → installable Python library | Best: Claude Sonnet 4.5 + Claude Code **40.2%** test pass. **Full passes are rare: at most 5 repos in one run.** Failure modes: premature "done", stopping to ask the user, loss of cross-file coherence, packaging errors, signature mismatches with the hidden tests. https://arxiv.org/html/2512.12730v2 | VERIFIED |
| **ProjDevBench** (arXiv 2602.01655, Feb 2026) | 20 problems, 6 agents. "Completion" (fill gaps in a partial codebase) vs "Creation" (from scratch) | **Overall acceptance 27.38%.** Copilot + Sonnet 4.5 execution score fell from **71.1% (completion) to 36.6% (creation)**. Failures: spec misalignment, edge cases, timeouts (13.9%), resource leaks, multi-file C++ structure. https://www.alphaxiv.org/abs/2602.01655 | VERIFIED |
| **RepoGenesis** (arXiv 2601.13943) | README → microservice repo | Failure causes: **cross-file consistency 50.2%, architectural coherence 26.0%, dependency management 23.8%** | REPORTED (search snippet) |
| **Zero2Repo** (arXiv 2609.38269, v3 2026-10-18) | **PRD + interface contract (package names, API and CLI entry points fixed) + empty workspace. Acceptance tests sealed until submission.** Binary reward. Python/TS/Go/C++. 17 tasks, 138 feature points, 80–585 hidden tests per task | **GPT-6 Astra + Codex 15/17 (88%). Claude Opus 5.5 + OpenCode 14/17 (82%).** Opus 5.5 + Claude Code 11/17. The median config is about 50%, and open models are 6–41%. "A judged failure is usually a near miss": failing runs passed 90–99% of hidden tests, and "a missing rule is enough". **No with/without-contract ablation.** https://arxiv.org/html/2609.38269 | VERIFIED |

App builders and vibe coding in the wild:
- **Security (VERIFIED, abstract):** Deng, Fan and Meng, arXiv 2606.23130 (Jun–Sep 2026). They collected 9,041 apps built with Claude Code and Lovable and audited 200 publicly deployed ones. **91.0% had ≥1 vulnerability.** There were 1,186 vulnerabilities in total, **65.8% rated Critical or High**, mostly broken access control, injection and auth failures. https://arxiv.org/abs/2606.23130
- **Escape.tech (REPORTED, vendor):** scanned 5,600+ public vibe-coded apps and found 2,000+ vulns, 400+ exposed secrets and 175 PII exposures. https://escape.tech/blog/methodology-how-we-discovered-vulnerabilities-apps-built-with-vibe-coding/ . Other vendor scans (41–45% of repos with hardcoded secrets; "1 in 23" of 30,998 live apps) are REPORTED and unverified.
- **Retention/production (REPORTED):** No builder publishes app survival or production rates. Bolt's CEO gave a market-wide 20–40% churn range (Aug 2025) and said consumer users churn fast while B2B retains. Lovable reports 50M projects and a >$500M run-rate (Jun 2026) but no survival data. https://sacra.com/research/eric-simons-bolt-b2b-vibe-coding/ ; https://www.techtimes.com/articles/318072/20260609/lovable-says-it-hit-500-million-run-rate-vibe-codings-maintenance-test-still-looms.htm . **Analyst:** the absence of survival data from builders who would benefit from publishing it is itself weak evidence.
- **Professional use (VERIFIED, survey):** Stack Overflow 2025 (~49k respondents) found **~72–77% say vibe coding is not part of their professional work**. Only 38% of agent users said agents improved code quality. https://stackoverflow.blog/2025/07/29/developers-remain-willing-but-reluctant-to-use-ai-the-2025-developer-survey-results-are-here

Large showcase greenfield builds:
- **OpenAI "Harness engineering"** (2026-02-11, VERIFIED primary blog): an internal product of about **1M LOC with "0 lines of manually-written code"**, built from 3 engineers growing to 7, with about 1,500 merged PRs (~3.5 per engineer per day). The team estimates about 1/10 of the hand-coding time. **It worked because of a rigid architecture:** a fixed per-domain layer order (Types → Config → Repo → Service → Runtime → UI), cross-cutting concerns only through one Providers interface, custom linters and structural tests that enforce the layering, data parsed at boundaries, and a ~100-line AGENTS.md pointing into a docs/ system of record. https://openai.com/index/harness-engineering/
- **Anthropic C compiler** (Carlini, Feb 2026, VERIFIED primary): 16 parallel Opus 4.6 agents ran about 2,000 sessions for under $20k and produced a **100k-line Rust C compiler** that builds Linux 6.9 (x86/ARM/RISC-V), QEMU, FFmpeg, SQLite, Postgres and Redis, with **~99% pass on most compiler test suites including GCC torture**. In the author's words: "it's important that the task verifier is nearly perfect, otherwise Claude will solve the wrong problem". **GCC as a known-good oracle** was what let the agents parallelise. "New features and bugfixes frequently broke existing functionality" until he added CI. Code quality is "nowhere near" an expert's. The assembler and linker were incomplete. https://www.anthropic.com/engineering/building-c-compiler . The Register's critique: the compiler can't compile Hello World without manual library paths (REPORTED). https://www.theregister.com/2026/02/13/anthropic_c_compiler
- **Cursor FastRender browser** (Jan 2026, REPORTED): agents ran for about a week and wrote 1M+ LOC. The CEO said it "kind of works". It was criticised for leaning on Servo and Taffy components and for build problems. https://www.theregister.com/2026/01/22/cursor_ai_wrote_a_browser/ ; https://simonwillison.net/2026/Jan/23/fastrender/

**Analyst read on (a):** greenfield is where agents generate the most *output*. But every from-scratch showcase that *worked* was in fact (c): a spec that already existed (the C standard, html5lib, GCC as oracle) or an architecture enforced by machine. Unconstrained greenfield "from an NL doc" produces near-misses and insecure apps.

### 2b. Brownfield

| Evidence | Finding | Label |
|---|---|---|
| **SWE-bench Verified** | OpenAI stopped reporting it in Feb 2026, calling it saturated and contaminated. Secondary reports say frontier models reproduce gold patches and that ~59% of audited problems have flawed tests. https://www.codesota.com/news/swe-bench-contamination-debate | REPORTED |
| **SWE-bench Pro** (Scale, arXiv 2509.16941 v2) | 731 public + 276 commercial tasks from **18 private startup codebases**. Reference patches average **107 LOC across 4.1 files**. v2: public best 43.6% (Sonnet 4.5), **commercial best 17.8%** (Opus 4.1). "Models maintain relatively stable performance for single-file problems but exhibit **sharp declines as file count increases**". At 10+ files only the best models stay above 10%. Some repos sit below 10% for every model, others above 50%. https://arxiv.org/html/2509.16941v2 | VERIFIED |
| SWE-bench Pro, late 2026 (Scale standardised harness, mini-swe-agent) | Public: Muse Spark 1.1 **61.5%**, gpt-5.4 59.1%, Opus 4.6 51.9%. https://labs.scale.com/leaderboard/swe_bench_pro_public | VERIFIED (leaderboard page) |
| SWE-bench Pro commercial/private, late 2026 | Aggregators: top **~51.5%** (Muse Spark 1.1), Opus 4.6 47.1%. Opus 4.5 45.9% public vs 23.4% commercial. Gemini 3.1 Pro 46.1% vs 32.2%. **A gap of roughly 10–22 points persists on private code.** Vendor-scaffold claims (Opus 5.5 89.9%, "Fable 5.2" 93%) are not comparable. https://www.morphllm.com/swe-bench-pro | REPORTED |
| **FeatureBench** (arXiv 2602.10975, ICLR 2026) | 200 multi-commit feature tasks in 24 repos. **Claude 4.5 Opus: 74.4% on SWE-bench but 11.0% on FeatureBench.** https://arxiv.org/abs/2602.10975 | VERIFIED |
| **FeatBench** (2026) | Features with code hints removed: best **29.9%**. https://arxiv.org/html/2509.22237v2 | REPORTED (snippet) |
| **METR "Many SWE-bench-passing PRs would not be merged"** (2026-03-10) | 296 agent PRs, 4 maintainers, 3 repos. **About half of test-passing PRs would not be merged.** The automated grader overstates by **~24 pp** normalised (~35 pp raw). 50% time horizon by grader vs maintainer: Sonnet 4.5 **~50 min vs ~8 min** (about 7×), GPT-5 39 vs 2 min. https://metr.org/notes/2026-03-10-many-swe-bench-passing-prs-would-not-be-merged-into-main/ | VERIFIED |
| METR algorithmic vs holistic (2025-08-12) | Claude 3.7 Sonnet on 18 real OSS issues: **38% pass maintainer tests, 0 of 15 reviewed PRs mergeable as-is**. It took an average of 42 min (26 min for test-passing ones) to make them mergeable. Every PR had at least 3 failure types (coverage, docs, lint, quality). https://metr.org/blog/2025-08-12-research-update-towards-reconciling-slowdown-with-time-horizons | VERIFIED |
| **METR time horizon** | Primary page: "no longer actively updated" (last update 2026-09-08). Messier tasks score lower *at the same length*, but the trend is similar. METR's tasks are "much 'cleaner' than real economically valuable labor". Agent performance "drops substantially" when scored holistically. https://metr.org/time-horizons/ . Secondary coverage of a Nov 2026 METR update: **doubling about every 3.6 months** (95% CI 2.1–4.9), a coding-only subset reportedly ~50 days, and an early Claude Mythos Preview at ~17h (CI ~8.5–55h). One source claims ~27h for the frontier on verifiable programming tasks. https://agitracker.io/blog/metr-time-horizons-2026/ | VERIFIED (page) / REPORTED (2026 figures) |
| **SWE-Lancer** (OpenAI, Feb 2025; last official update Jul 2025) | No maintained 2026 leaderboard. Self-reported third-party scores only. https://openai.com/index/swe-lancer/ | VERIFIED (status) |
| **AIDev field data** (arXiv 2602.08915, MSR '26) | 7,156 agent PRs. Acceptance: Codex 77.9%, Cursor 74.5%, Copilot 68.0%, Devin 61.6%. Docs PRs are accepted much more than new features: one version gives **82.1% vs 66.1%**, and the versions conflict. https://arxiv.org/html/2602.08915 | REPORTED (numbers inconsistent across versions) |
| **Agarwal/He/Vasilescu** (above) | Agents raise warnings (+18%) and cognitive complexity (+39%) in existing repos | VERIFIED |

**Analyst read on (b):** brownfield is where agents look worst once you hold them to "would a maintainer merge it" rather than "did the tests pass". The penalty scales with files touched, codebase health, privacy (training-data distance) and messiness. Note the Karpathy datapoint (Oct 2025): nanochat was "basically entirely hand-written". Agents were "net unhelpful", "possibly the repo is too far off the data distribution". REPORTED via https://analyticsindiamag.com/ai-news-updates/andrej-karpathy-says-nanochat-is-entirely-hand-written-not-vibe-coded/ (OPINION/anecdote).

### 2c. Bounded work against a contract (spec + tests/oracle)

| Evidence | Finding | Label |
|---|---|---|
| **Zero2Repo** (above) | Contract + sealed tests: top agents **82–88%** full-pass on whole-repo builds. Failures are near misses, often from one missing spec rule | VERIFIED |
| **ORACLE-SWE** (arXiv 2604.07789 v4, 2026-11-14) | Ablation of information signals on SWE-bench Verified/Live/Pro. A **reproduction test** (an executable acceptance criterion) adds **+19 to +28 pp**, and **+44.1 pp on bug-fix tasks** (from a 23.2% baseline). Execution context adds +9–14, API-usage info +8–14, edit location +6–12, regression tests +2–4. Ordering: "Reproduction Test >> Execution Context ∼ API Usage >> Edit Location >> Regression Test". https://arxiv.org/html/2604.07789v4 | VERIFIED |
| **Tests in the prompt** (TiCoder, arXiv 2404.10100; Mathews & Nagappan, arXiv 2402.13521) | GPT-4-32k on MBPP: pass@1 **67.1% → 78.3% (one test) → 80.9% (all tests)**. TDD prompting lets models solve harder problems. But "Tests as Prompt" (arXiv 2505.09027) found extra prompting tricks on top of tests give inconsistent gains. https://arxiv.org/pdf/2404.10100 | VERIFIED (older models) |
| **REST → MCP** (arXiv 2507.16044 v4, Apr 2026) | Of 116 official MCP servers, 88.6% are REST-backed and **92% are bare API wrappers** exposing a median 19% of operations. Automated generation of MCP tools from 80 OpenAPI contracts succeeded for **76%**, rising to **94.2%** with automated spec repair. https://arxiv.org/abs/2507.16044 | VERIFIED |
| **JustHTML / justjshtml** (Simon Willison, 2025-12-14/15) | Emil Stenström built a Python HTML5 parser with agents against **html5lib-tests**, the implementation-independent conformance suite browser vendors use. Willison then had Codex/GPT-5.2 port it to JS in **~4.5 h from two prompts, passing 9,200 html5lib tests**. Others repeated it in OCaml and Swift ("vibespiling"). https://simonwillison.net/2025/Dec/15/porting-justhtml/ | VERIFIED (primary blog; anecdote) |
| **Anthropic C compiler** (above) | ~99% on standard compiler suites. A near-perfect verifier plus an oracle enabled parallel progress | VERIFIED (primary; contested by The Register) |
| **Google spec-driven test generation** (Tufano et al., arXiv 2608.17177, 2026) | An agent that first extracts behavioural contracts, then writes tests: **+9.8 pp bug detection, +2.5 pp branch coverage** on 90 Google production bugs (Gemini 3 Flash), at ~38% more tokens. https://arxiv.org/abs/2608.17177 | REPORTED (abstract via search) |
| **Underspecification** (Ambig-SWE, ICLR 2026, arXiv 2502.13069) | On underspecified SWE-bench variants, interaction recovers up to 74% over non-interactive. Most models **fail to detect underspecification** and don't ask. LHAW and ClarEval (2026) agree. https://arxiv.org/html/2502.13069v3 | REPORTED (abstract) |
| **Monorepo case study** (Linkov, AI Engineer World's Fair 2026) | The same *bounded* refactor was one-shot by Opus 4.8. A *whole-codebase* rebuild with GPT-5.5 returned ~2k LOC of scaffolding that was missing key pieces. https://www.ai.engineer/talks/7vn4WpqNpck-benchmarking-coding-agents-on-new-vs-legacy | REPORTED (single case) |

**What I could not find:** a benchmark that directly scores agents writing a **plugin or extension against a host API** (VS Code extension, Shopify app, ERP plugin), or a controlled with-contract vs without-contract ablation on the same tasks. The closest are AgentScript-Eval (arXiv 2611.13183: 100 execution-graded tasks authoring agents in an enterprise DSL against a real host plugin, numbers not read) and Agent-Diff (arXiv 2602.11224: state-diff evaluation against replicas of Slack, Box and Linear APIs). **This is the evidence gap in the thesis.**

**Analyst read on (c):** the evidence is consistent across very different setups: benchmarks, ablations, frontier case studies. Agents become reliable when (1) the interface is fixed, (2) there is an executable oracle they cannot edit, and (3) the task fits in a small context. Bounded extensions give you all three cheaply. The residual failure mode moves *upstream into the spec*: "a missing rule is enough" (Zero2Repo), and a regenerated system "may pass the available tests and still lose behavior that matters in production" (arXiv 2611.04383).

---

## 3. What raises agent success (cross-cutting)

| Factor | Evidence | Label |
|---|---|---|
| **Executable acceptance tests / reproduction tests** | ORACLE-SWE +19–44 pp. TiCoder +11–14 pp. Carlini: "verifier nearly perfect" | VERIFIED |
| **Tests the agent can't edit** | [04] ImpossibleBench: restricting test access was the most effective mitigation. Zero2Repo seals its tests | VERIFIED |
| **Fewer files touched / smaller context** | SWE-bench Pro sharp decline with file count. NoLiMa ~90%→50% from 1k to 32k tokens (cited by Denisov-Blanch). Anthropic docs: "performance degrades as [context] fills" https://code.claude.com/docs/en/best-practices | VERIFIED |
| **Code health / modularity** | Borg et al. (FORGE 2026): 15–30% lower refactoring break risk in healthy code. CodeScene: 40–45% fewer tokens (REPORTED). Denisov-Blanch: clean codebases gain more (REPORTED) | VERIFIED / REPORTED |
| **Loosely coupled architecture, fast feedback** | [04] DORA 2025: gains for loosely coupled teams with fast feedback, little or no benefit when tightly coupled. DORA AI Capabilities Model: seven capabilities "amplify" AI (I could not read the full list). https://dora.dev/ai/capabilities-model | VERIFIED (survey, associative) |
| **Mechanically enforced architecture** | OpenAI harness engineering: layered domains, a single Providers interface, linters with remediation text, boundary parsing | VERIFIED (single primary case) |
| **Typed interfaces** | Mündler et al. (PLDI 2025, arXiv 2504.09246): **~94% of compile errors in LLM-generated TypeScript are type-check failures**. Type-constrained decoding cuts compile errors 52–75% and raises correctness 3.5–5.5% relative. But arXiv 2606.21619 finds unconstrained decoding can beat constrained, and the technique needs logit access (not available via closed APIs). **Typing helps mainly as a fast verifier in the loop, not as a magic bullet.** | VERIFIED / OPINION |
| **Popular language, on-distribution code** | Denisov-Blanch: niche languages gain little or go negative. Karpathy nanochat anecdote | VERIFIED / REPORTED |
| **Specs written down** | Google spec-driven tests +9.8 pp. Spec Kit, Kiro, Tessl: **no measured success-rate studies found**. A 2026 SDD paper calls the evidence base "immature" (arXiv 2609.00252) | REPORTED |

---

## 4. Ecosystem signals: has the number of extensions/connectors exploded, and what happened to quality?

| Ecosystem | Volume | Quality signal | Label |
|---|---|---|---|
| **Official MCP Registry** | **15,494 unique servers (2026-07-08) → 57,098 (11-05) → 83,293 (12-05)**: 5.4× in five months, +46% in the last 30 days. https://mcpcensus.com/stats . Earlier: ~30k (Sept) [04]; Anthropic cited >10k active public servers in Dec 2025 (REPORTED) | Census health flags: 12% "issues" (archived or deleted repo, deprecated package), 74% "healthy" (explicitly *not* a security claim), 14% unknown. Only 47% DNS-verified namespaces. In one 69-hour window (Nov 21–24) **31.7% of 3,290 new names came from one GitHub account**: 1,044 templated servers from a 0-star repo. The registry says to "expect minimal moderation". https://dev.to/sarathkavuru/mcp-registry-growth-in-69-hours-3290-new-servers-1044-from-one-github-account-nov-2026-5db | REPORTED (third-party census of the official API; consistent across two sources) |
| MCP security | arXiv 2506.13538: of 1,899 servers, 7.2% had general vulnerabilities and 5.5% tool poisoning. arXiv 2608.00150: 68 reportable vulns in 414 dynamically audited internet-facing servers. [04]: postmark-mcp, GlassWorm | VERIFIED (abstracts/snippets) |
| **Apple App Store** | Sensor Tower: Q1 2026 new submissions **235,800, +84% YoY**. H1 2026 ~560k (about 2×) with **downloads +~2%**. On pace for >1M in 2026, versus the 2016 record of 890k. Apple reportedly pulled or blocked vibe-coding apps (Replit, Vibecode) under the self-modifying-app rules. https://9to5mac.com/2026/04/06/app-store-sees-84-surge-in-new-apps-as-ai-coding-tools-take-off/ . [04] Wharton: ~30k → ~100k monthly releases; usage across App Store, Play, Chrome Web Store and SourceForge flat or falling | REPORTED (Sensor Tower via press); VERIFIED (Wharton) |
| **Shopify App Store** | Forum census (2026-10-28): **29,245 apps from 18,376 partners; about half launched in 2026; 80% of 2026 launches have zero reviews**. Another analysis: 2,713 launches in May 2026 alone. Staff said submission-rate limits were coming, and hundreds of apps were reportedly removed. https://community.shopify.dev/t/the-app-store-is-dead-backed-by-numbers/39176 | REPORTED (community data) |
| **Open VSX / VS Code** | No reliable count growth found. Malicious waves: GlassWorm 72+ (from Jan 2026) and 73 sleepers (Apr), plus **77 "evil twin" extensions in one week** (Jul 26–Aug 1 2026). https://thehackernews.com/2026/08/open-vsx-removes-77-malicious-evil-twin.html | REPORTED |
| **npm** | Sonatype Q3 2026: **149,329 malicious OSS packages logged in the quarter, 89.5% on npm**. Q2 npm share 96.6%. 1.8M malicious packages logged across ecosystems in a decade. "Flooding Dropper" campaign: ~850 packages. https://www.sonatype.com/blog/q3-2026-open-source-malware-index-when-compromise-compounds . I found no data on total-publish growth or the share of AI-generated packages | REPORTED (vendor) |

**Verdict (analyst):** yes, the long tail of extensions and connectors has exploded: MCP up 5× in five months, Shopify apps doubling in a year, App Store submissions about 2×. Usage has not followed (Wharton: flat usage; Shopify: 80% of new apps unreviewed; App Store downloads +2%). Quality and trust signals deteriorate at the same time: templated bulk publishing, malicious look-alikes, registries that verify only namespace ownership. **Writing an extension or protocol implementation is now a commodity. Being trusted, discovered and safely installable is not.** This matches the REST→MCP finding that 92% of MCP servers are bare wrappers, which are trivially generatable (76–94% automated success).

---

## 5. The flip side: when building is trivially cheap, do people still need swappable modules?

- **The "disposable implementations" argument** (arXiv 2611.04383, Nov 2026, VERIFIED abstract, no empirical data): agents may make implementations disposable, so you regenerate rather than maintain. The inputs that survive are **requirements, tests, architectural constraints and operational records**. Its warning: a regenerated system "may pass the available tests and still lose behavior that matters in production". Published examples show replacement is *possible*, not that *repeated* regeneration is safe or economical. https://arxiv.org/abs/2611.04383
- **ESEM 2026, "Software Supply Chains Are Dead: Use-Case-Oriented Regeneration"**: cheaper local generation shifts build-vs-reuse away from shared artifacts (REPORTED, title and snippet). https://drops.dagstuhl.de/storage/00lipics/lipics-vol394-esem2026/LIPIcs.ESEM.2026.64/LIPIcs.ESEM.2026.64.pdf
- **Practitioners**: Tuan-Anh Tran (2026-01-15), "Architecture for disposable systems": stable, well-specified contracts with a disposable generated layer (OPINION). https://tuananh.net/2026/01/15/architecture-for-disposable-systems/ . Chad Fowler's "regenerative software" (2025): components rebuilt from specs and tests (OPINION, REPORTED via https://aipatternbook.com/regenerative-software). InfoQ: regenerating shared UI libraries discards hard-won expertise such as accessibility (OPINION). https://www.infoq.com/articles/regeneratable-ui-component-library/
- **Karpathy**: Software 3.0 and "keep AI on a leash" [04]. In Feb 2026 he reframed "vibe coding" as superseded by **"agentic engineering"** (structured, human-supervised) and reported going from ~80% manual to ~80% agent coding (REPORTED via https://thenewstack.io/vibe-coding-is-passe-karpathy-has-a-new-name-for-the-future-of-software/). OPINION.
- **Build vs buy data** (REPORTED, secondary): Retool (Feb 2026, 817 of its own customers): ~35% replaced at least one SaaS tool with a custom build. McKinsey (Aug 2026): 32% of orgs declined at least one software purchase because agents could build it. Both are unverified against primaries, and Retool's sample is biased toward building. https://www.omegavp.com/insight/enterprise-ai-build-vs-buy-rebuild-test/
- I did **not** find primary a16z, Sequoia or Andrew Ng essays on "regenerate vs reuse" in this pass. Secondary pages attribute a "long tail of previously uneconomical tools" framing to a16z (REPORTED, unverified).

**Analyst synthesis:** the regenerate camp and the swappable-module camp converge on the *same* artifact: **a stable contract plus a conformance suite**, with the implementation behind it disposable. JustHTML is the clearest example: html5lib-tests (the contract) made the implementation regenerable in a new language in hours. So cheap regeneration doesn't remove the need for module boundaries. It **moves the value from the module to the boundary and its tests.** What it *does* weaken is the case for a marketplace of third-party *implementations*. If anyone can regenerate a connector in an afternoon, a catalogue of connectors is a commodity, as the MCP and Shopify data already show. What stays scarce is the contract, the conformance suite, the sandbox and the trust and distribution layer.

---

## 6. Conclusion

### Ranked answer (late 2026)

1. **Most reliable: (c) bounded work against a defined contract with an executable, agent-proof oracle.** Evidence strength **medium**. It is consistent across benchmarks (Zero2Repo 82–88% top full-pass), ablations (ORACLE-SWE: acceptance test +19–44 pp), older controlled studies (tests in prompt +11–14 pp) and frontier case studies (C compiler ~99%, JustHTML 9,200/9,200). What's missing is a controlled head-to-head on plugin or extension tasks against a host API.
2. **Most raw output: (a) small, simple greenfield.** Evidence strength **medium-strong** for productivity (+30–40% net, Git-measured; app-store volume about 2×). **Low** reliability once you check security (91% vulnerable) or whole-repo correctness (27–40%).
3. **Least productive and least reliable: (b) complex brownfield.** Evidence strength **strong**: 0–10% gains; private-repo penalty of roughly 10–25 pp on SWE-bench Pro; FeatureBench 11%; ~50% of test-passing PRs unmergeable; +39% cognitive complexity after agent adoption; sharp decline with files touched.

### Implications: a framework where every feature is a bounded, typed, tested extension (Bridger) vs a monolithic product

- **Supports Bridger (analyst, from the evidence above):** in a large product, the framework turns what would be (b) "change a big existing product" into (c) "implement this typed interface and pass this host-owned conformance suite". Every lever the evidence identifies is built into it: small context per task, a fixed typed boundary, executable acceptance tests the agent cannot edit, loose coupling (DORA), and structurally enforced architecture (OpenAI harness). It also limits the blast radius of the 91%-vulnerable failure mode via sandboxing and permissions ([04] §4). The product therefore stays in the "AI-productive" regime as it grows, where a monolith drifts toward brownfield-complex over time (Agarwal et al.; CodeScene's two-month cancellation).
- **What to build accordingly:** the scarce assets are (1) the contract (types plus behavioural spec), (2) a **sealed, host-owned conformance suite** with reproduction-style acceptance tests, (3) the sandbox and permission manifest, and (4) the trust and distribution layer. Not the extension count.

### Honest counter-arguments

1. **A well-architected monolith gets the same benefits.** OpenAI's 1M-LOC agent-built product used layered domains and lint-enforced boundaries *without* a runtime plugin system. A modular monolith with strict internal interfaces and tests may capture most of the gain without the cost of a plugin runtime, versioned host APIs and isolation. (OPINION, strong.)
2. **The hard part moves to the spec, and it is the team's job.** Zero2Repo failures trace to single missing rules. Ambig-SWE shows agents rarely notice underspecification. Kleppmann [04]: specification becomes the challenge. A framework doesn't write your contracts for you, and bad contracts make every extension wrong *consistently*.
3. **Extensions are already a commodity.** MCP is up 5× in five months with templated bulk publishing. Shopify has 80% of new apps with no reviews. The App Store is up 2× with flat downloads. "Lots of AI-built extensions" is not a moat. The moat must be the verification and certification plus distribution layer ([04]).
4. **Regeneration may beat swapping.** If an implementation can be regenerated against the same contract in hours, "swappable third-party modules" matter less than "a regenerable reference implementation". Bridger should present extensions as *disposable implementations of host-owned contracts*, not as durable assets.
5. **Contract churn is brownfield in disguise.** When the host API evolves, every extension becomes a brownfield migration (see Odoo upgrade breakage [04]; MCPEvol-Bench studies agents under evolving servers, arXiv 2607.14642). Versioning and compatibility discipline is a cost the monolith doesn't pay.
6. **Tests passing ≠ correct.** METR: grader-measured time horizons overstate maintainer-accepted ones by about 7×. Carlini: "easy to see tests pass and assume the job is done". A conformance suite raises the floor but doesn't replace review.
7. **The gap may close.** Time horizons double about every 3.6 months (REPORTED), and private-repo SWE-bench Pro rose from 17.8% to ~51.5% in about a year (REPORTED). If brownfield reliability keeps catching up, the relative advantage of bounded extensions narrows. The *absolute* advantage of good oracles is unlikely to disappear (analyst).
8. **Thin direct evidence.** No benchmark I found directly measures agents building plugins or extensions against a host API with and without a contract. The Bridger thesis rests on inference from adjacent evidence, which is strong but indirect. **A cheap, high-value internal experiment:** run the same features as (i) Bridger extensions with sealed conformance tests and (ii) edits to a monolith, and measure first-pass acceptance and review time.

---

## Verification note (added 2026-12-06 by the synthesising session)

Three preprints were re-read at their arXiv abstract pages:

- **Zero2Repo (arXiv 2609.38269).** The abstract describes 11 tasks, and the strongest agent "solves only 10". The 15/17 and 14/17 figures above are **not** in the abstract; use 10 of 11. "Every failing submission passes 90-99% of the hidden tests" is confirmed.
- **Vibe-coded app security (arXiv 2606.23130).** Confirmed: 200 audited apps, 1,186 vulnerabilities, 91.0% of apps with at least one, 65.77% of vulnerabilities Critical or High.
- **ORACLE-SWE (arXiv 2604.07789).** The paper exists, but its abstract gives **no** per-signal effect sizes. The +19–28 and +44.1 point figures are unverified; do not quote them.
