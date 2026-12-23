import { expect, it } from "vitest";
import { shortenHomeFolder } from "./homeFolder";

it.each([
  ["cat /Users/me/app/package.json", "cat ~/app/package.json"],
  ["cd /home/user/app && bun test", "cd ~/app && bun test"],
  ["ls '/Users/me'; open file:///Users/me/a", "ls '~'; open file://~/a"],
  ['--out="/Users/me/b" /Users/you/c', '--out="~/b" ~/c'],
  ["type C:\\Users\\Ada Berg\\notes.txt", "type ~\\notes.txt"],
  ["copy C:\\Users\\me D:\\backup", "copy ~ D:\\backup"],
  ["clang -I/Users/me/sdk -L/Users/me/lib", "clang -I~/sdk -L~/lib"],
  ['{"text":"one\\n/Users/me/a"}', '{"text":"one\\n~/a"}'],
])("writes a person's home folder as ~ in %s", (text, shown) => {
  expect(shortenHomeFolder(text)).toBe(shown);
});

it.each([
  "ls /tmp/build",
  "src/home/page.tsx",
  "https://example.com/home/page",
  "/Users/Shared/tools",
  "rm -rf /Users/*/Library/Caches",
  "for d in /home/*/; do ls /home/{ada,bo}; done",
  "dir C:\\Users\\*\\AppData",
  "Reset the password form\nand check the bearer token",
])("leaves %s as it was written", (text) => {
  expect(shortenHomeFolder(text)).toBe(text);
});

it("cuts what is longer than its place allows", () => {
  expect(shortenHomeFolder("/Users/me/abcdef", 6)).toBe("~/abc…");
});
