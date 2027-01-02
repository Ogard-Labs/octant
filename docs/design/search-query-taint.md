# Search queries on a tainted thread

This topic specification owns the patterns that make the native harness refuse
a `web-search` query on a tainted thread. Architecture owns the rule itself:
under Strict, on a tainted thread the tool-call policy refuses a query that
looks like it carries data, before any request leaves, with a named reason
([Architecture: native harness](native-harness.md#native-harness)). The rule
follows the [guardrail level](approvals.md#guardrail-levels-and-strict): it
refuses at Guarded and Reviewed, and at Full access only records the mark,
never prompting or blocking. Outside Strict no query is refused for these
patterns: it goes to the endpoint the person configured and the thread keeps
its mark (maintainer decision, 2026-11-21).

The rule applies to every `web-search` call the harness's tool-call policy
decides: a harness thread's in folder and checkout threads, and a harness text thread's
while its research is on, whose only search is the harness's own. A text
thread on another provider is offered the same `web-search` definition, run
through its research route rather than the harness, and this refusal does not
apply there ([Architecture: Web search](web-search-backends.md#web-search)).

## Refused patterns

A query is refused when it is longer than 200 characters; contains a URL (a
scheme, `www.`, a dotted name ending in letters or a punycode `xn--` label, with or
without a trailing root dot, followed by a path, query, or fragment,
optionally after a port, or an IPv4 address followed by a port or
path); contains an email address; contains a run of 16 or more hex digits;
contains three or more `%XX` or `\xXX` escaped bytes in a row; contains a
base64 run (24 or more base64
characters mixing upper case, lower case, and digits, or 16 or more ending
in `=` padding); or contains a token of 20 or more characters, split on
whitespace and path punctuation, that mixes letters and digits at 3.5 or more
bits of Shannon entropy per character.

## Verification

`searchQueryRefusalUnderTaint` in `packages/domain/src/untrustedContentPolicy.ts`
decides, and `packages/domain/src/untrustedContentPolicy.test.ts` holds its
tests.
