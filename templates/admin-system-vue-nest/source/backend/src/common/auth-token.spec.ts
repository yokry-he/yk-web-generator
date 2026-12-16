import { UnauthorizedException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { verifyJwtPayload } from "./auth-token";

describe("verifyJwtPayload", () => {
  it("converts invalid or expired JWT errors to UnauthorizedException", async () => {
    const jwtService = {
      verifyAsync: vi.fn().mockRejectedValue(new Error("jwt expired")),
    };

    await expect(verifyJwtPayload(jwtService as never, "expired-token")).rejects.toBeInstanceOf(
      UnauthorizedException
    );
  });
});
