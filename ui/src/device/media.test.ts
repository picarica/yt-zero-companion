import { expect, test } from "bun:test";
import { videoBlob } from "./media";

test("only full video responses can become phone copies", async () => {
  const headers = { "Content-Type": "video/mp4", "Content-Length": "4" };
  const read = (response: Response, size: number) => videoBlob(response, size, () => {}).then(blob => blob.size, () => null);
  expect(await read(new Response("data", { headers }), 4)).toBe(4);
  expect(await read(new Response("data", { headers }), 8)).toBe(null);
  expect(await read(new Response("data", { headers, status: 206 }), 4)).toBe(null);
  expect(await read(new Response("html"), 4)).toBe(null);
});