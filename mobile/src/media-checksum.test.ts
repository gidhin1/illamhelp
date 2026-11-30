import { describe, expect, it, vi } from "vitest";
import { getInfoAsync, readAsStringAsync } from "expo-file-system";
import { mediaChecksum } from "./media-checksum";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-file-system", () => ({
  EncodingType: { Base64: "base64" },
  getInfoAsync: vi.fn(),
  readAsStringAsync: vi.fn()
}));

describe("native upload checksums", () => {
  it("hashes the selected file bytes and detects a short read", async () => {
    vi.mocked(getInfoAsync).mockResolvedValue({
      exists: true, isDirectory: false, size: 3, uri: "file:///document", modificationTime: 1
    });
    vi.mocked(readAsStringAsync).mockResolvedValueOnce("YWJj").mockResolvedValueOnce("YWI=");
    expect(await mediaChecksum("file:///document")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    await expect(mediaChecksum("file:///document")).rejects.toThrow("This file changed");
  });
});
