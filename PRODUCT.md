# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Octant first serves solo power users who coordinate many active projects and repositories with AI agents. They need to move between threads quickly, understand what is running or blocked, inspect evidence, and intervene without losing the current work context.

## Product Purpose

Octant is a local-first agent development environment for conversations, folder work and code across multiple AI providers. It succeeds when one person can supervise concurrent project work, use thread-owned tools beside the conversation, check the results, and decide which conversations still need attention.

## Positioning

Octant makes the host authoritative for Project, thread, provider, approval, workspace, and agent-run state. Providers remain replaceable execution engines behind one durable hierarchy, while project data, credentials, journals, and tools stay on machines the user controls.

## Operating Context

Users work across repositories and document projects with long-running threads, child AgentRuns, terminals, browser sessions, files, reviews, pull requests, approvals, plans, and delivery evidence. The primary workspace is the active thread. The sidebar organizes Projects and threads, while the right dock and bottom panel hold live tools owned by that thread.

## Capabilities and Constraints

- There is one kind of thread, one list and one New thread action. What a thread can do follows from what it is given: nothing, a folder or a checkout. The host checks that each time ([architecture](docs/architecture.md#one-thread-and-its-bindings)).
- A folder or checkout is an approved root; a thread without one has no filesystem authority.
- Child AgentRuns inherit or narrow parent authority and use one provider-neutral hierarchy.
- Project and thread state is local-first, journaled, rebuildable, and server-authoritative.
- The interface must remain usable with many Projects and concurrent runs.
- Tool regions must never obscure ownership or starve the active thread.
- Unsupported, stale, denied, unavailable, and failed states must remain explicit.
- The app-managed core tools stay provider-neutral. Tier-1 providers (Claude Code and Codex) carry deep native workflow support, while generic and ACP providers (OpenCode, Pi, Mistral Vibe, and other ACP agents) run cleanly on their honest generic capabilities and native setup without chasing bespoke per-CLI parity ([architecture](docs/architecture.md#overview-and-principles)). Octant's own agent, Octant Harness, is experimental and off until a person turns it on.
- Guardrails are on by default and a person may lower them to Full access (no sandbox, no prompts) globally, per Project, or per thread; first run asks which mode new threads start in, pre-selects Auto, and never defaults to Full access; threads with a folder share one capability set; Octant is never stricter than a key provider's own app. Privacy, signed updates, host-side authority checks, and the rule that an agent force-pushes only on the person's say never change ([architecture](docs/architecture.md#overview-and-principles)).

## Brand Commitments

The product name is Octant. The interface is an original workbench: calm, clean and compact, in dark and light alike, with drawn and dithered grounds and see-through panels as scenery and never in the way of reading. [DESIGN.md](DESIGN.md#the-look) says what that look is and which parts of it bind. No external product's assets, branding, or distinctive structure is copied into the interface; provider and service names appear only where they identify an integration. Octant must avoid too much chrome, low contrast, careless parts, and sparse screens that hide useful project or orchestration state.

## Evidence on Hand

- Product and architecture contract: `docs/architecture.md` (what is built today, system boundaries, and major product decisions), `DESIGN.md`, and the topic specifications indexed in `docs/design/README.md`; contributor contract: `AGENTS.md`.
- Current visual contract: `DESIGN.md`.
- Maintainer-supplied reference screenshots for sidebar, terminal, Environment, and overall workspace density.
- No external customer claims, benchmarks, testimonials, or telemetry are available and none should be fabricated.

## Product Principles

1. Keep the active work legible while making many Projects easy to scan.
2. Show authority, ownership, progress, and blocked state without creating a second task system.
3. Keep tools beside the thread and preserve their server-owned lifecycle.
4. Prefer compact, high-information layouts over either dashboard walls or empty canvases.
5. Make every visible action work, explain its refusal, or remain absent.

## Accessibility & Inclusion

The shared renderer targets WCAG AA, complete keyboard operation, visible focus, reduced motion and transparency support, non-color status cues, and stable recovery from loading, error, unavailable, and denied states.
