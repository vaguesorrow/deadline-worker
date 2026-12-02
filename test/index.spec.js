import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index.js";

describe("Telegram webhook Worker", () => {
	it("reports that the bot is running", async () => {
		const response = await SELF.fetch("http://example.com");
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("Bot is running");
	});

	it("rejects a webhook request without the shared secret", async () => {
		const request = new Request("http://example.com", { method: "POST" });
		const response = await worker.fetch(request, { WEBHOOK_SECRET: "test-secret" });
		expect(response.status).toBe(403);
	});

	it("accepts an update with the shared secret", async () => {
		const request = new Request("http://example.com", {
			method: "POST",
			headers: { "X-Telegram-Bot-Api-Secret-Token": "test-secret" },
			body: JSON.stringify({ update_id: 1 }),
		});
		const response = await worker.fetch(request, { WEBHOOK_SECRET: "test-secret" });
		expect(response.status).toBe(200);
	});
});
