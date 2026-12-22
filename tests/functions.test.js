import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mapHistoryForGemini, sanitizeHistory, escapeHtml } from "../public/utils.js";

const startChat = vi.hoisted(() => vi.fn());

vi.mock("@google/generative-ai", async (importOriginal) => ({
  ...(await importOriginal()),
  GoogleGenerativeAI: class {
    getGenerativeModel() {
      return { startChat };
    }
  },
}));

import { GoogleGenerativeAIAbortError } from "@google/generative-ai";
import handler from "../api/functions.js";

async function call(body, method = "POST") {
  const res = {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
  await handler({ method, body }, res);
  return res;
}

beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.spyOn(console, "error").mockImplementation(() => {});
  startChat.mockReset();
  startChat.mockReturnValue({
    sendMessage: async () => ({ response: { text: () => "Hi there!" } }),
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("api/functions", () => {
  it("passes the conversation sent by the browser on to Gemini", async () => {
    const history = mapHistoryForGemini([
      { role: "User", text: "My name is Ana" },
      { role: "Solstice", text: "Nice to meet you, Ana!" },
    ]);

    const res = await call({ message: "What is my name?", history });

    expect(res.statusCode).toBe(200);
    expect(res.body.reply).toBe("Hi there!");
    expect(startChat).toHaveBeenCalledWith({
      history: [
        { role: "user", parts: [{ text: "My name is Ana" }] },
        { role: "model", parts: [{ text: "Nice to meet you, Ana!" }] },
      ],
    });
  });

  it("rejects empty and very long messages", async () => {
    expect((await call({ message: " " })).statusCode).toBe(400);
    expect((await call({ message: "a".repeat(2001) })).statusCode).toBe(400);
    expect(startChat).not.toHaveBeenCalled();
  });

  it("tries the next model when one takes too long", async () => {
    startChat.mockReturnValueOnce({
      sendMessage: async () => {
        throw new GoogleGenerativeAIAbortError("Request aborted");
      },
    });
    const res = await call({ message: "Hello" });
    expect(res.statusCode).toBe(200);
    expect(res.body.modelUsed).toBe("gemini-3.1-flash-lite");
  });

  it("does not expose internal error details", async () => {
    startChat.mockImplementation(() => {
      throw new Error("secret detail");
    });
    const res = await call({ message: "Hello" });
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("secret detail");
  });
});

describe("sanitizeHistory", () => {
  it("returns an empty list for invalid input", () => {
    expect(sanitizeHistory(undefined)).toEqual([]);
    expect(sanitizeHistory("x")).toEqual([]);
    expect(sanitizeHistory([{ role: "system", parts: [{ text: "x" }] }, null])).toEqual([]);
  });

  it("limits the length and always starts with a user message", () => {
    const history = Array.from({ length: 10 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "model",
      parts: [{ text: String(i) }],
    }));
    const result = sanitizeHistory(history, 3);
    expect(result.map((m) => m.parts[0].text)).toEqual(["8", "9"]);
  });
});

describe("escapeHtml", () => {
  it("turns tags into plain text", () => {
    expect(escapeHtml('<img src=x onerror="alert(1)">')).toBe(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"
    );
  });
});
