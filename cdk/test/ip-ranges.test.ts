import { restrictsAddresses } from "../lib/utils/ip-ranges";

const ALL_V6 = [
  "0000:0000:0000:0000:0000:0000:0000:0000/1",
  "8000:0000:0000:0000:0000:0000:0000:0000/1",
];

describe("restrictsAddresses", () => {
  test("lists that cover every address restrict nothing", () => {
    expect(restrictsAddresses(["0.0.0.0/1", "128.0.0.0/1"], ALL_V6)).toBe(false);
    expect(restrictsAddresses(["0.0.0.0/0"], ["::/0"])).toBe(false);
    // Overlaps and order do not matter.
    expect(
      restrictsAddresses(["128.0.0.0/1", "0.0.0.0/0", "10.0.0.0/8"], ["8000::/1", "::/1"])
    ).toBe(false);
  });

  test("a gap or a missing family restricts", () => {
    expect(restrictsAddresses(["0.0.0.0/1"], ALL_V6)).toBe(true);
    expect(restrictsAddresses(["0.0.0.0/0"], [])).toBe(true);
    expect(restrictsAddresses(["192.168.0.0/16"], ["::/0"])).toBe(true);
    expect(restrictsAddresses(["0.0.0.0/0", "not-an-ip"], ["2001:db8::/32"])).toBe(true);
  });
});
