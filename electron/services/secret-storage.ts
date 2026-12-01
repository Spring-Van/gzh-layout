const PROTECTED_SECRET_PREFIX = 'safe-storage:v1:';

export interface SafeStorageAdapter {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

export class SecretStorageUnavailableError extends Error {}

export class SecretStorage {
  constructor(private readonly adapter: SafeStorageAdapter) {}

  isProtected(value: string | undefined): boolean {
    return Boolean(value?.startsWith(PROTECTED_SECRET_PREFIX));
  }

  protect(value: string | undefined): string | undefined {
    if (!value || this.isProtected(value)) return value;
    this.ensureAvailable();
    const encrypted = this.adapter.encryptString(value).toString('base64');
    return `${PROTECTED_SECRET_PREFIX}${encrypted}`;
  }

  /**
   * 解开受保护的密钥。
   *
   * 解不开时返回 `undefined` 而不是抛错 —— safeStorage 的密钥绑定 userData 目录
   * （Chromium 存在 `Local State` 里），换目录、换机器、换 Windows 账户、重装系统后
   * 旧密文都解不开。这种情况只影响这一个字段（用户重填即可），不该让整个应用起不来。
   */
  reveal(value: string | undefined, onDecryptFailure?: (error: unknown) => void): string | undefined {
    if (!value || !this.isProtected(value)) return value;
    this.ensureAvailable();
    const encoded = value.slice(PROTECTED_SECRET_PREFIX.length);
    try {
      return this.adapter.decryptString(Buffer.from(encoded, 'base64'));
    } catch (error) {
      onDecryptFailure?.(error);
      return undefined;
    }
  }

  protectFields<T extends object, K extends keyof T>(record: T, fields: readonly K[]): T {
    const result = { ...record };
    for (const field of fields) {
      const value = result[field];
      if (typeof value === 'string') result[field] = this.protect(value) as T[K];
    }
    return result;
  }

  revealFields<T extends object, K extends keyof T>(
    record: T,
    fields: readonly K[],
    onDecryptFailure?: (error: unknown) => void,
  ): T {
    const result = { ...record };
    for (const field of fields) {
      const value = result[field];
      if (typeof value === 'string') result[field] = this.reveal(value, onDecryptFailure) as T[K];
    }
    return result;
  }

  hasUnprotectedFields<T extends object, K extends keyof T>(record: T, fields: readonly K[]): boolean {
    return fields.some((field) => {
      const value = record[field];
      return typeof value === 'string' && value.length > 0 && !this.isProtected(value);
    });
  }

  private ensureAvailable(): void {
    if (!this.adapter.isEncryptionAvailable()) {
      throw new SecretStorageUnavailableError('Operating system credential encryption is unavailable');
    }
  }
}
