import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { Config } from "../../config/index.ts";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const testConfigDir = resolve(process.cwd(), "__test_configs__");
let testCounter = 0;

function uniqueConfigPath(): string {
  testCounter++;
  const dir = resolve(testConfigDir, `test_${testCounter}`);
  mkdirSync(dir, { recursive: true });
  return resolve(dir, "mojkit.config.ts");
}

function writeConfig(path: string, content: string): void {
  writeFileSync(path, content);
}

beforeEach(() => {
  Config.reset();
  delete process.env.MOJKIT_CONFIG_PATH;
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("MOJKIT_CONFIG_")) delete process.env[key];
  }
  mkdirSync(testConfigDir, { recursive: true });
});

afterEach(() => {
  try {
    rmSync(testConfigDir, { recursive: true, force: true });
  } catch {}
});

describe("Config", () => {
  describe("Singleton pattern", () => {
    it("should return the same instance", () => {
      const instance1 = Config.getInstance();
      const instance2 = Config.getInstance();
      expect(instance1).toBe(instance2);
    });

    it("should return a fresh instance after reset", () => {
      const instance1 = Config.getInstance();
      Config.reset();
      const instance2 = Config.getInstance();
      expect(instance1).not.toBe(instance2);
    });
  });

  describe("Default Configuration", () => {
    it("should use default values when config file doesn't specify them", async () => {
      const configPath = uniqueConfigPath();
      writeConfig(configPath, `
        export default async function config() {
          return {
            domains: { "Test.Domain": {} },
            messageBus: {},
          };
        }
      `);
      process.env.MOJKIT_CONFIG_PATH = configPath;

      const config = await Config.getInstance().load();

      expect(config.messageBus).toEqual({});
      expect(config.service?.name).toBe("mojkit-service");
      expect(config.service?.environment).toBe("development");
    });

    it("should allow config file to override defaults", async () => {
      const configPath = uniqueConfigPath();
      writeConfig(configPath, `
        export default async function config() {
          return {
            domains: { "Test.Domain": {} },
            messageBus: { url: "amqp://file", prefetchCount: 4 },
            service: { name: "custom-service", environment: "production" },
          };
        }
      `);
      process.env.MOJKIT_CONFIG_PATH = configPath;

      const config = await Config.getInstance().load();

      expect(config.messageBus.url).toBe("amqp://file");
      expect(config.messageBus.prefetchCount).toBe(4);
      expect(config.service?.name).toBe("custom-service");
      expect(config.service?.environment).toBe("production");
    });

    it("should follow full precedence: env > params > file > defaults", async () => {
      const configPath = uniqueConfigPath();
      writeConfig(configPath, `
        export default async function config() {
          return {
            domains: { "Test.Domain": {} },
            messageBus: { url: "amqp://file", prefetchCount: 4 },
            service: { name: "file-service", environment: "staging" },
          };
        }
      `);
      process.env.MOJKIT_CONFIG_PATH = configPath;
      process.env.MOJKIT_CONFIG_SERVICE_ENVIRONMENT = "production";

      const config = await Config.getInstance().load({
        messageBus: { url: "amqp://params" },
        service: { name: "param-service" },
      });

      expect(config.service?.environment).toBe("production");
      expect(config.messageBus.url).toBe("amqp://params");
      expect(config.messageBus.prefetchCount).toBe(4);
      expect(config.service?.name).toBe("param-service");
    });
  });

  describe("Config file loading", () => {
    it("should load config from MOJKIT_CONFIG_PATH", async () => {
      const configPath = uniqueConfigPath();
      writeConfig(configPath, `
        export default async function config() {
          return {
            domains: { "Custom.Domain": {} },
            messageBus: { url: "amqp://loaded" },
            service: { name: "loaded-service" },
          };
        }
      `);
      process.env.MOJKIT_CONFIG_PATH = configPath;

      const config = await Config.getInstance().load();
      expect(config.service?.name).toBe("loaded-service");
      expect(config.messageBus.url).toBe("amqp://loaded");
    });

    it("should reload config when MOJKIT_CONFIG_PATH changes", async () => {
      const path1 = uniqueConfigPath();
      const path2 = uniqueConfigPath();

      writeConfig(path1, `
        export default async function config() {
          return { domains: {}, messageBus: {}, service: { name: "first" } };
        }
      `);
      writeConfig(path2, `
        export default async function config() {
          return { domains: {}, messageBus: {}, service: { name: "second" } };
        }
      `);

      process.env.MOJKIT_CONFIG_PATH = path1;
      const config1 = await Config.getInstance().load();
      expect(config1.service?.name).toBe("first");

      process.env.MOJKIT_CONFIG_PATH = path2;
      const config2 = await Config.getInstance().load();
      expect(config2.service?.name).toBe("second");
    });
  });

  describe("Parameter merging", () => {
    it("should merge parameters over config file values", async () => {
      const configPath = uniqueConfigPath();
      writeConfig(configPath, `
        export default async function config() {
          return {
            domains: { "Test.Domain": {} },
            messageBus: { url: "amqp://file", prefetchCount: 1 },
          };
        }
      `);
      process.env.MOJKIT_CONFIG_PATH = configPath;

      const config = await Config.getInstance().load({
        messageBus: { url: "amqp://params", prefetchCount: 4 },
      });

      expect(config.messageBus.url).toBe("amqp://params");
      expect(config.messageBus.prefetchCount).toBe(4);
    });

    it("should deep merge nested parameters", async () => {
      const configPath = uniqueConfigPath();
      writeConfig(configPath, `
        export default async function config() {
          return {
            domains: { "Test.Domain": {} },
            messageBus: {},
            service: { name: "test-service", environment: "dev" }
          };
        }
      `);
      process.env.MOJKIT_CONFIG_PATH = configPath;

      const config = await Config.getInstance().load({
        service: { environment: "production" },
      });

      expect(config.service?.name).toBe("test-service");
      expect(config.service?.environment).toBe("production");
    });
  });

  describe("Environment variable parsing", () => {
    it("should parse environment variables into config", async () => {
      const configPath = uniqueConfigPath();
      writeConfig(configPath, `
        export default async function config() {
          return {
            domains: {},
            messageBus: {},
            service: { name: "file-service", environment: "staging" },
          };
        }
      `);
      process.env.MOJKIT_CONFIG_PATH = configPath;
      process.env.MOJKIT_CONFIG_SERVICE_NAME = "env-service";
      process.env.MOJKIT_CONFIG_SERVICE_ENVIRONMENT = "production";

      const config = await Config.getInstance().load();

      expect(config.service?.name).toBe("env-service");
      expect(config.service?.environment).toBe("production");
    });

    it("should parse nested environment variables", async () => {
      const configPath = uniqueConfigPath();
      writeConfig(configPath, `
        export default async function config() {
          return {
            domains: {},
            messageBus: {},
          };
        }
      `);
      process.env.MOJKIT_CONFIG_PATH = configPath;
      process.env.MOJKIT_CONFIG_EXTRA_NESTED_VALUE = "env-value";
      process.env.MOJKIT_CONFIG_EXTRA_COUNT = "8";

      const config = await Config.getInstance().load();

      expect((config as any).extra?.nested?.value).toBe("env-value");
      expect((config as any).extra?.count).toBe(8);
    });

    it("should prefer env over params and file", async () => {
      const configPath = uniqueConfigPath();
      writeConfig(configPath, `
        export default async function config() {
          return {
            domains: {},
            messageBus: {},
            service: { environment: "file" },
          };
        }
      `);
      process.env.MOJKIT_CONFIG_PATH = configPath;
      process.env.MOJKIT_CONFIG_SERVICE_ENVIRONMENT = "production";

      const config = await Config.getInstance().load({
        service: { environment: "params" },
      });

      expect(config.service?.environment).toBe("production");
    });
  });

  describe("Error handling", () => {
    it("should throw when config file does not exist", async () => {
      process.env.MOJKIT_CONFIG_PATH = "/nonexistent/path/mojkit.config.ts";
      await expect(Config.getInstance().load()).rejects.toThrow();
    });

    it("should throw when config file does not export a default function", async () => {
      const configPath = uniqueConfigPath();
      writeConfig(configPath, `export default { domains: {}, messageBus: {} };`);
      process.env.MOJKIT_CONFIG_PATH = configPath;

      await expect(Config.getInstance().load()).rejects.toThrow(
        "Config file must export a default function",
      );
    });

    it("should throw when config function returns null", async () => {
      const configPath = uniqueConfigPath();
      writeConfig(configPath, `
        export default async function config() { return null; }
      `);
      process.env.MOJKIT_CONFIG_PATH = configPath;

      await expect(Config.getInstance().load()).rejects.toThrow(
        "Config function must return a valid MojkitConfig object",
      );
    });

    it("should throw when config is missing the domains property", async () => {
      const configPath = uniqueConfigPath();
      writeConfig(configPath, `
        export default async function config() { return { messageBus: {} }; }
      `);
      process.env.MOJKIT_CONFIG_PATH = configPath;

      await expect(Config.getInstance().load()).rejects.toThrow(
        'MojkitConfig must have a "domains" property',
      );
    });

    it("should throw when trying to get config before loading", () => {
      expect(() => Config.getInstance().get()).toThrow(
        "Configuration has not been loaded",
      );
    });
  });
});
