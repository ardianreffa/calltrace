import { describe, expect, it } from "vitest";
import { judgeAddresses, pickTweetCa } from "../src/extract";

const AUJM = "AUjM4bZpYBCSzsT4gLJUHfh61PJ4HnJXhCTenc15pump";
const HLXA = "HLXa8TgMpY2Q3FCHDRHuYteAgF12H2aeSeweSr72pump";
const FT7W = "FT7wJDH92J3mtwHmpX3RViUDRKdKvLAcmVXCz9Uupump";
const GZHE = "GzheoRy2WDYmQpGeUmzAueawfJ6JxYuShh6yCaEopump";
const F374 = "F3741WScS6TEpJNeMru887hWR8d4cwYxXQBwdcEdAbLP";

describe("pickTweetCa", () => {
  it("picks the ✅ community CA over the ❌ cabal one (label on the line above)", () => {
    const text = `The $SUZY cabal is fucking pathetic.\n\nY'all really that scared of us? 😂\n\n✅ COMMUNITY :\n${AUJM}\n\n❌ CABAL : ${HLXA}`;
    expect(judgeAddresses(text).map((v) => v.stance)).toEqual(["positive", "negative"]);
    expect(pickTweetCa(text)).toBe(AUJM);
  });
  it("picks the official CA when the others are listed as fakes", () => {
    const text = `✅ The ONLY official $SUZY CA:\n${FT7W}\n\n⚠️ Beware of fake contracts / scammers!\n❌ ${AUJM}\n❌ ${GZHE}\n❌ ${F374}`;
    expect(pickTweetCa(text)).toBe(FT7W);
  });
  it("keeps a single CA and gives up on two neutral ones", () => {
    expect(pickTweetCa(`bought $SUZY ${HLXA}`)).toBe(HLXA);
    expect(pickTweetCa(`$A ${HLXA}\n$B ${AUJM}`)).toBeUndefined();
    expect(pickTweetCa(`$SUZY is a scam\n❌ CABAL : ${HLXA}`)).toBeUndefined();
  });
});
