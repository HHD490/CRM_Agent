import { randomUUID } from "node:crypto";

export interface OssObjectClient {
  put(
    name: string,
    file: Buffer,
    options?: { headers?: Record<string, string> },
  ): Promise<unknown>;
  delete(name: string): Promise<unknown>;
  signatureUrlV4(
    method: "GET",
    expires: number,
    request: undefined,
    objectName: string,
  ): Promise<string>;
}

export interface UploadedAudio {
  objectKey: string;
  signedUrl: string;
  cleanup(): Promise<void>;
}

export interface RemoteAudioTransport {
  upload(input: { sessionId: string; file: File }): Promise<UploadedAudio>;
}

function normalizedPrefix(value: string): string {
  const prefix = value.trim().replace(/^\/+/, "").replace(/\/*$/, "/");
  if (!prefix || prefix === "/") {
    throw new Error("ALIYUN_OSS_PREFIX must name a directory prefix");
  }
  const parts = prefix.split("/").filter(Boolean);
  if (parts.some((part) => part === "." || part === "..")) {
    throw new Error("ALIYUN_OSS_PREFIX must not contain dot path segments");
  }
  return prefix;
}

function fileExtension(name: string): string {
  const match = name.toLowerCase().match(/\.[a-z0-9]{1,10}$/);
  return match?.[0] ?? ".audio";
}

function safeSessionId(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 100) || "session";
}

export class OssAudioTransport implements RemoteAudioTransport {
  private readonly prefix: string;

  constructor(
    private readonly client: OssObjectClient,
    prefix: string,
    private readonly signedUrlExpiresSeconds = 7_200,
  ) {
    this.prefix = normalizedPrefix(prefix);
  }

  async upload(input: { sessionId: string; file: File }): Promise<UploadedAudio> {
    const objectKey = [
      this.prefix,
      safeSessionId(input.sessionId),
      "/",
      randomUUID(),
      fileExtension(input.file.name),
    ].join("");
    const bytes = Buffer.from(await input.file.arrayBuffer());
    await this.client.put(objectKey, bytes, {
      headers: {
        "Content-Type": input.file.type || "application/octet-stream",
      },
    });
    const signedUrl = await this.client.signatureUrlV4(
      "GET",
      this.signedUrlExpiresSeconds,
      undefined,
      objectKey,
    );

    return {
      objectKey,
      signedUrl,
      cleanup: async () => {
        await this.client.delete(objectKey);
      },
    };
  }
}
