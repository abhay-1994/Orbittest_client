import { describe, expect, it } from "vitest";
import { highlightJs, type CodeSegment } from "./js-highlight";

const text = (segs: CodeSegment[]) => segs.map((s) => s.text).join("");
const classOf = (segs: CodeSegment[], token: string) => segs.find((s) => s.text === token)?.cls;

describe("highlightJs", () => {
  it("reconstructs the source verbatim", () => {
    const src = 'const x = 1; // note\not.test("ok", () => ot.expect(x).toBe(1));';
    expect(text(highlightJs(src))).toBe(src);
  });

  it("classifies keywords, literals, globals, strings, numbers and comments", () => {
    const segs = highlightJs('const a = true; ot.test("n", 42); // c');
    expect(classOf(segs, "const")).toBe("tok-keyword");
    expect(classOf(segs, "true")).toBe("tok-literal");
    expect(classOf(segs, "ot")).toBe("tok-global");
    expect(classOf(segs, '"n"')).toBe("tok-string");
    expect(classOf(segs, "42")).toBe("tok-number");
    expect(segs.some((s) => s.cls === "tok-comment" && s.text.includes("// c"))).toBe(true);
  });

  it("leaves plain identifiers uncolored", () => {
    expect(classOf(highlightJs("myVar"), "myVar")).toBeNull();
  });

  it("handles block comments and template strings", () => {
    const segs = highlightJs("/* block */ `tpl`");
    expect(segs.some((s) => s.cls === "tok-comment" && s.text === "/* block */")).toBe(true);
    expect(segs.some((s) => s.cls === "tok-string" && s.text === "`tpl`")).toBe(true);
  });
});
