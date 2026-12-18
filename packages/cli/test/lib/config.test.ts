import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	ConfigError,
	getChainUrl,
	getHistoryUrl,
	getIndexerUrl,
	loadConfig,
	loadConfiguredActor,
} from "../../src/lib/config";

describe("loadConfig", () => {
	let tmpDir: string;
	const origEnv = { ...process.env };
	const origCwd = process.cwd();

	beforeEach(() => {
		tmpDir = realpathSync(mkdtempSync(join(tmpdir(), "player-config-test-")));
		delete process.env.PLAYER_CONFIG;
	});

	afterEach(() => {
		rmSync(tmpDir, { recursive: true, force: true });
		process.env = { ...origEnv };
		process.chdir(origCwd);
	});

	test("reads an actor without a private key and tolerates absent actor or config", () => {
		const options = {cwd: tmpDir, userConfigDir: join(tmpDir, "missing")};
		expect(loadConfiguredActor(options)).toBeUndefined();
		writeFileSync(join(tmpDir, "config.ini"), "[default]\nactor=reader\n");
		expect(loadConfiguredActor(options)).toBe("reader");
		writeFileSync(join(tmpDir, "config.ini"), "[default]\n");
		expect(loadConfiguredActor(options)).toBeUndefined();
	});

	test("$PLAYER_CONFIG path overrides cwd and user dir", () => {
		const explicitPath = join(tmpDir, "explicit.ini");
		writeFileSync(explicitPath, "[default]\nprivate_key=PVT_K1_explicit\nactor=exactor\n");
		process.env.PLAYER_CONFIG = explicitPath;

		// Put a decoy in cwd to prove it's ignored.
		writeFileSync(
			join(tmpDir, "config.ini"),
			"[default]\nprivate_key=PVT_K1_decoy\nactor=decoy\n",
		);
		process.chdir(tmpDir);

		const cfg = loadConfig();
		expect(cfg.privateKey).toBe("PVT_K1_explicit");
		expect(cfg.actor).toBe("exactor");
		expect(cfg.permission).toBe("active");
		expect(cfg.source).toBe(explicitPath);
	});

	test("cwd config.ini used when $PLAYER_CONFIG is unset", () => {
		const cwdPath = join(tmpDir, "config.ini");
		writeFileSync(cwdPath, "[default]\nprivate_key=PVT_K1_cwd\nactor=cwdactor\n");
		process.chdir(tmpDir);

		const cfg = loadConfig({ userConfigDir: join(tmpDir, "nonexistent") });
		expect(cfg.privateKey).toBe("PVT_K1_cwd");
		expect(cfg.source).toBe(cwdPath);
	});

	test("user config dir used as last resort", () => {
		const userDir = join(tmpDir, "userdir");
		const userPath = join(userDir, "config.ini");
		mkdirSync(userDir, { recursive: true });
		writeFileSync(userPath, "[default]\nprivate_key=PVT_K1_userdir\nactor=useractor\n");
		// cwd deliberately has no config.ini
		process.chdir(tmpDir);

		const cfg = loadConfig({ userConfigDir: userDir });
		expect(cfg.privateKey).toBe("PVT_K1_userdir");
		expect(cfg.source).toBe(userPath);
	});

	test("permission defaults to 'active' when key is omitted", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(iniPath, "[default]\nprivate_key=PVT_K1_x\nactor=a\n");
		process.env.PLAYER_CONFIG = iniPath;

		const cfg = loadConfig();
		expect(cfg.permission).toBe("active");
	});

	test("honors explicit permission value from config file", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(iniPath, "[default]\nprivate_key=PVT_K1_x\nactor=a\npermission=owner\n");
		process.env.PLAYER_CONFIG = iniPath;

		const cfg = loadConfig();
		expect(cfg.permission).toBe("owner");
	});

	test("throws ConfigError listing all searched paths when no config file exists", () => {
		const userDir = join(tmpDir, "userdir-empty");
		process.chdir(tmpDir);
		expect(() => loadConfig({ userConfigDir: userDir })).toThrow(ConfigError);
		try {
			loadConfig({ userConfigDir: userDir });
		} catch (err) {
			expect(err).toBeInstanceOf(ConfigError);
			const message = (err as Error).message;
			expect(message).toContain(join(tmpDir, "config.ini"));
			expect(message).toContain(join(userDir, "config.ini"));
			expect(message).toContain("shiploadcli init");
		}
	});

	test("private_key is optional; a restricted-key player resolves it at signing time instead", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(iniPath, "[default]\nactor=a\n");
		process.env.PLAYER_CONFIG = iniPath;

		const cfg = loadConfig();
		expect(cfg.privateKey).toBeUndefined();
		expect(cfg.actor).toBe("a");
	});

	test("server_permission wins over the older permission spelling", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(
			iniPath,
			"[default]\nactor=a\npermission=owner\nserver_permission=shipload\n",
		);
		process.env.PLAYER_CONFIG = iniPath;

		const cfg = loadConfig();
		expect(cfg.permission).toBe("shipload");
	});

	test("permission falls back to the older spelling when server_permission is absent", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(iniPath, "[default]\nactor=a\npermission=owner\n");
		process.env.PLAYER_CONFIG = iniPath;

		const cfg = loadConfig();
		expect(cfg.permission).toBe("owner");
	});

	test("platformPermission is read from config and undefined when absent", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(iniPath, "[default]\nactor=a\nplatform_permission=shipload.nex\n");
		process.env.PLAYER_CONFIG = iniPath;

		expect(loadConfig().platformPermission).toBe("shipload.nex");

		const other = join(tmpDir, "other.ini");
		writeFileSync(other, "[default]\nactor=a\n");
		process.env.PLAYER_CONFIG = other;
		expect(loadConfig().platformPermission).toBeUndefined();
	});

	test("throws ConfigError when config file is missing actor", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(iniPath, "[default]\nprivate_key=PVT_K1_x\n");
		process.env.PLAYER_CONFIG = iniPath;

		expect(() => loadConfig()).toThrow(ConfigError);
		try {
			loadConfig();
		} catch (err) {
			expect((err as Error).message).toContain("actor");
		}
	});

	test("throws ConfigError when $PLAYER_CONFIG is set to a nonexistent path", () => {
		const missingPath = join(tmpDir, "does-not-exist.ini");
		process.env.PLAYER_CONFIG = missingPath;
		// Put a decoy config.ini in cwd and user dir — they must NOT be used.
		writeFileSync(
			join(tmpDir, "config.ini"),
			"[default]\nprivate_key=PVT_K1_decoy\nactor=decoy\n",
		);
		const userDir = join(tmpDir, "user");
		mkdirSync(userDir, { recursive: true });
		writeFileSync(
			join(userDir, "config.ini"),
			"[default]\nprivate_key=PVT_K1_decoy2\nactor=decoy2\n",
		);
		process.chdir(tmpDir);

		expect(() => loadConfig({ userConfigDir: userDir })).toThrow(ConfigError);
		try {
			loadConfig({ userConfigDir: userDir });
		} catch (err) {
			expect((err as Error).message).toContain("$PLAYER_CONFIG");
			expect((err as Error).message).toContain(missingPath);
			expect((err as Error).message).toContain("does not exist");
		}
	});

	test("indexer.url parsed when [indexer] section present", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(
			iniPath,
			"[default]\nprivate_key=PVT_K1_x\nactor=a\n\n[indexer]\nurl=https://idx.example.com\n",
		);
		process.env.PLAYER_CONFIG = iniPath;

		const cfg = loadConfig();
		expect(cfg.indexerUrl).toBe("https://idx.example.com");
	});

	test("indexerUrl defaults to the public jungle4 indexer when [indexer] section is absent", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(iniPath, "[default]\nprivate_key=PVT_K1_x\nactor=a\n");
		process.env.PLAYER_CONFIG = iniPath;

		const cfg = loadConfig();
		expect(cfg.indexerUrl).toBe("https://jungle4.shiploadgame.com");
	});

	test("getIndexerUrl returns the public jungle4 indexer when the section is missing", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(iniPath, "[default]\nprivate_key=PVT_K1_x\nactor=a\n");
		process.env.PLAYER_CONFIG = iniPath;

		expect(getIndexerUrl()).toBe("https://jungle4.shiploadgame.com");
	});

	test("getIndexerUrl returns the configured URL when present", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(
			iniPath,
			"[default]\nprivate_key=PVT_K1_x\nactor=a\n\n[indexer]\nurl=https://idx.example.com\n",
		);
		process.env.PLAYER_CONFIG = iniPath;

		expect(getIndexerUrl()).toBe("https://idx.example.com");
	});

	test("chain.url parsed when [chain] section present", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(
			iniPath,
			"[default]\nprivate_key=PVT_K1_x\nactor=a\n\n[chain]\nurl=https://jungle4.greymass.com\n",
		);
		process.env.PLAYER_CONFIG = iniPath;

		const cfg = loadConfig();
		expect(cfg.chainUrl).toBe("https://jungle4.greymass.com");
	});

	test("history.url parsed when [history] section present", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(
			iniPath,
			"[default]\nprivate_key=PVT_K1_x\nactor=a\n\n[history]\nurl=https://history.example.test\n",
		);
		process.env.PLAYER_CONFIG = iniPath;

		const cfg = loadConfig();
		expect(cfg.historyUrl).toBe("https://history.example.test");
	});

	test("webapp.url parsed when [webapp] section present", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(
			iniPath,
			"[default]\nprivate_key=PVT_K1_x\nactor=a\n\n[webapp]\nurl=http://localhost:5173\n",
		);
		process.env.PLAYER_CONFIG = iniPath;

		const cfg = loadConfig();
		expect(cfg.webappUrl).toBe("http://localhost:5173");
	});

	test("chainUrl and historyUrl are undefined when sections absent", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(iniPath, "[default]\nprivate_key=PVT_K1_x\nactor=a\n");
		process.env.PLAYER_CONFIG = iniPath;

		const cfg = loadConfig();
		expect(cfg.chainUrl).toBeUndefined();
		expect(cfg.historyUrl).toBeUndefined();
	});

	test("getChainUrl throws ConfigError naming the section when missing", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(iniPath, "[default]\nprivate_key=PVT_K1_x\nactor=a\n");
		process.env.PLAYER_CONFIG = iniPath;

		expect(() => getChainUrl()).toThrow(ConfigError);
		try {
			getChainUrl();
		} catch (err) {
			expect((err as Error).message).toContain("[chain]");
			expect((err as Error).message).toContain("url");
		}
	});

	test("getHistoryUrl throws ConfigError naming the section when missing", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(iniPath, "[default]\nprivate_key=PVT_K1_x\nactor=a\n");
		process.env.PLAYER_CONFIG = iniPath;

		expect(() => getHistoryUrl()).toThrow(ConfigError);
		try {
			getHistoryUrl();
		} catch (err) {
			expect((err as Error).message).toContain("[history]");
			expect((err as Error).message).toContain("url");
		}
	});

	test("getChainUrl / getHistoryUrl return configured URLs when present", () => {
		const iniPath = join(tmpDir, "config.ini");
		writeFileSync(
			iniPath,
			"[default]\nprivate_key=PVT_K1_x\nactor=a\n\n[chain]\nurl=https://chain.example\n\n[history]\nurl=https://history.example\n",
		);
		process.env.PLAYER_CONFIG = iniPath;

		expect(getChainUrl()).toBe("https://chain.example");
		expect(getHistoryUrl()).toBe("https://history.example");
	});

	describe("[track] section", () => {
		test("loads default_sort, default_type_filter, default_status_filter", () => {
			const iniPath = join(tmpDir, "config.ini");
			writeFileSync(
				iniPath,
				[
					"[default]",
					"private_key=PVT_K1_x",
					"actor=alice",
					"",
					"[track]",
					"default_sort = eta",
					"default_type_filter = ship",
					"default_status_filter = resolvable",
					"",
				].join("\n"),
			);
			process.env.PLAYER_CONFIG = iniPath;

			const cfg = loadConfig();
			expect(cfg.track.defaultSort).toBe("eta");
			expect(cfg.track.defaultTypeFilter).toBe("ship");
			expect(cfg.track.defaultStatusFilter).toBe("resolvable");
		});

		test("falls back to in-code defaults when [track] is absent", () => {
			const iniPath = join(tmpDir, "config.ini");
			writeFileSync(iniPath, "[default]\nprivate_key=PVT_K1_x\nactor=alice\n");
			process.env.PLAYER_CONFIG = iniPath;

			const cfg = loadConfig();
			expect(cfg.track.defaultSort).toBe("type+id");
			expect(cfg.track.defaultTypeFilter).toBe("all");
			expect(cfg.track.defaultStatusFilter).toBe("all");
		});

		test("rejects invalid default_sort value", () => {
			const iniPath = join(tmpDir, "config.ini");
			writeFileSync(
				iniPath,
				[
					"[default]",
					"private_key=PVT_K1_x",
					"actor=alice",
					"",
					"[track]",
					"default_sort = nonsense",
					"",
				].join("\n"),
			);
			process.env.PLAYER_CONFIG = iniPath;

			expect(() => loadConfig()).toThrow(ConfigError);
			try {
				loadConfig();
			} catch (err) {
				expect((err as Error).message).toContain("default_sort");
			}
		});
	});
});
