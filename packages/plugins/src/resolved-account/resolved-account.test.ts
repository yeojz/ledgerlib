import { describe, expect, it } from "vitest";
import { displayedAccount } from "./resolved-account.js";

describe("displayedAccount", () => {
  it("joins the local and the remote account with the reserved segment", () => {
    expect(displayedAccount("Assets:Shared:Household", "Equity:Contributions:Personal")).toBe(
      "Assets:Shared:Household:@:Equity:Contributions:Personal",
    );
  });

  it("keeps the local sub-account in front of the marker", () => {
    expect(
      displayedAccount("Assets:Shared:Household:Savings", "Equity:Contributions:Personal"),
    ).toBe("Assets:Shared:Household:Savings:@:Equity:Contributions:Personal");
  });
});
