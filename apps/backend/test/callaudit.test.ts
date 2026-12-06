import { describe, expect, it } from "vitest";
import { judgeCall, tweetCashtags } from "../src/callaudit.js";

const CA = "4B8CdHPZ8ng1CtMP2Jk2W8wGAwJ5nJnap1deVsz2pump";
const A = "TokA1111111111111111111111111111111111111";
const B = "TokB1111111111111111111111111111111111111";

describe("judgeCall", () => {
  it("flags tokens that are not the tweet's CA (copycat, quote side)", () => {
    const text = `$BUTTHOLE ${CA} send it`;
    expect(judgeCall(CA, text, [CA]).verdict).toBe("keep");
    expect(judgeCall("CboMcopycat1111111111111111111111111111111", text, [CA]).verdict).toBe("wrong");
    expect(judgeCall("GyjgPig111111111111111111111111111111111111", text, [CA]).verdict).toBe("wrong");
  });
  it("uses today's cashtag resolution when the tweet has no CA, and keeps unclear ones", () => {
    expect(judgeCall(A, "$AAA", [A]).verdict).toBe("keep");
    expect(judgeCall(B, "$AAA", [A]).verdict).toBe("wrong");
    expect(judgeCall(B, "$AAA", [null]).verdict).toBe("unknown");
    expect(tweetCashtags("$aaa and $AAA, $Bb")).toEqual(["$AAA", "$BB"]);
  });
});
