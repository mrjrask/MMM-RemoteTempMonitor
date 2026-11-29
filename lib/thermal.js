/**
 * Thermal profiles for MMM-RemoteTempMonitor.
 *
 * Raspberry Pi firmware throttles at different temperatures depending on the
 * board, so one color scale cannot fit every device:
 *   - Pi 4 / 400 / CM4 / 5 / 500 / CM5: soft throttle from 80°C, hard limit 85°C.
 *   - Pi 3 Model B+ / A+: soft limit 60°C by default (temp_soft_limit), hard 85°C.
 *   - Pi 1 / 2 / 3B / Zero / Zero 2 W / CM1 / CM3: no soft step, hard limit 85°C.
 *   - macOS / Windows / other PCs: CPUs routinely run 90-100°C under load.
 *
 * Shared by the MagicMirror front end (loaded via getScripts, exposed as
 * window.RemoteTempThermal) and by Node (node_helper and the CLI).
 */
(function(root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) {
        module.exports = api;
    }
    if (root && typeof window !== "undefined") {
        root.RemoteTempThermal = api;
    }
}(typeof self !== "undefined" ? self : this, function() {
    "use strict";

    // Highest tier first, as getTier walks them.
    const TIERS = [
        { key: "extreme", className: "temp-extreme", label: "Extreme" },
        { key: "critical", className: "temp-critical", label: "Critical" },
        { key: "severe", className: "temp-severe", label: "Severe" },
        { key: "veryHot", className: "temp-very-hot", label: "Very hot" },
        { key: "hotter", className: "temp-hotter", label: "Hotter" },
        { key: "hot", className: "temp-hot", label: "Hot" },
        { key: "warmer", className: "temp-warmer", label: "Warmer" },
        { key: "warm", className: "temp-warm", label: "Warm" }
    ];
    const NORMAL_TIER = { key: "normal", className: "temp-normal", label: "Normal" };

    const PROFILES = {
        // `thresholds: null` means "use the module's tempThresholds setting".
        "pi-soft80": {
            description: "Raspberry Pi 4/5 family: soft throttle 80°C, hard limit 85°C",
            softLimit: 80,
            hardLimit: 85,
            models: ["4", "400", "CM4", "5", "500", "CM5"],
            thresholds: null
        },
        "pi-soft60": {
            description: "Raspberry Pi 3 Model B+/A+: soft limit 60°C, hard limit 85°C",
            softLimit: 60,
            hardLimit: 85,
            models: ["3B+", "3A+"],
            thresholds: {
                warm: 45, warmer: 48, hot: 51, hotter: 54,
                veryHot: 56, severe: 58, critical: 60, extreme: 85
            }
        },
        "pi-hard85": {
            description: "Raspberry Pi 1/2/3B/Zero/CM1/CM3: hard limit 85°C only",
            softLimit: null,
            hardLimit: 85,
            models: ["1", "2", "3", "0", "0W", "0W2", "CM1", "CM3", "CM3+"],
            thresholds: null
        },
        desktop: {
            description: "Mac/Windows/PC CPUs: run hotter by design",
            softLimit: null,
            hardLimit: null,
            platforms: ["macos", "darwin", "windows", "win32", "linux"],
            thresholds: {
                warm: 60, warmer: 65, hot: 70, hotter: 75,
                veryHot: 80, severe: 85, critical: 90, extreme: 95
            }
        }
    };

    const DEFAULT_THRESHOLDS = {
        warm: 50, warmer: 55, hot: 60, hotter: 65,
        veryHot: 70, severe: 75, critical: 80, extreme: 85
    };

    // Ordered most-specific first ("pi 400" before "pi 4", "3 model b plus" before "pi 3").
    const MODEL_PATTERNS = [
        ["compute module 5", "CM5"],
        ["compute module 4", "CM4"],
        ["compute module 3 plus", "CM3+"],
        ["compute module 3", "CM3"],
        ["compute module", "CM1"],
        ["pi 500", "500"],
        ["pi 5", "5"],
        ["pi 400", "400"],
        ["pi 4", "4"],
        ["pi 3 model b plus", "3B+"],
        ["pi 3 model a plus", "3A+"],
        ["pi 3", "3"],
        ["pi 2", "2"],
        ["zero 2", "0W2"],
        ["zero w", "0W"],
        ["zero", "0"],
        ["raspberry pi model", "1"]
    ];

    function parsePiModel(modelText) {
        if (!modelText) return null;
        const text = String(modelText).replace(/\u0000/g, " ").toLowerCase().replace(/\s+/g, " ").trim();
        if (text.includes("cm5")) return "CM5";
        for (const [needle, name] of MODEL_PATTERNS) {
            if (text.includes(needle)) return name;
        }
        return null;
    }

    function isPlainObject(value) {
        return value !== null && typeof value === "object" && !Array.isArray(value);
    }

    function numericOnly(thresholds) {
        const result = {};
        if (!isPlainObject(thresholds)) return result;
        for (const tier of TIERS) {
            if (typeof thresholds[tier.key] === "number" && Number.isFinite(thresholds[tier.key])) {
                result[tier.key] = thresholds[tier.key];
            }
        }
        return result;
    }

    function lookup(map, key) {
        if (!isPlainObject(map) || key == null) return null;
        return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
    }

    function getProfileName(device) {
        const model = device && device.pi_model;
        if (model) {
            for (const name of Object.keys(PROFILES)) {
                const models = PROFILES[name].models;
                if (models && models.includes(String(model))) return name;
            }
            return null;
        }
        const platform = device && device.platform ? String(device.platform).toLowerCase() : "";
        if (platform && PROFILES.desktop.platforms.includes(platform)) return "desktop";
        return null;
    }

    /**
     * Resolve the color thresholds for one device. Precedence, later wins:
     *   1. tempThresholds (module default; also the Pi 4/5 scale)
     *   2. the built-in profile for the device's model/platform (unless modelAwareThresholds is false)
     *   3. tempThresholdsByModel[pi_model or platform]
     *   4. tempThresholdsByHost[hostname]
     * Overrides may be partial; missing tiers are inherited.
     */
    function resolveThresholds(device, config) {
        const cfg = config || {};
        const base = Object.assign({}, DEFAULT_THRESHOLDS, numericOnly(cfg.tempThresholds));
        let resolved = base;
        let profile = null;

        if (cfg.modelAwareThresholds !== false) {
            profile = getProfileName(device);
            if (profile && PROFILES[profile].thresholds) {
                resolved = Object.assign({}, PROFILES[profile].thresholds);
            }
        }

        const d = device || {};
        const byModel = lookup(cfg.tempThresholdsByModel, d.pi_model) || lookup(cfg.tempThresholdsByModel, d.platform);
        if (byModel) resolved = Object.assign({}, resolved, numericOnly(byModel));
        const byHost = lookup(cfg.tempThresholdsByHost, d.hostname);
        if (byHost) resolved = Object.assign({}, resolved, numericOnly(byHost));

        return { thresholds: resolved, profile };
    }

    function getTier(celsius, thresholds) {
        for (const tier of TIERS) {
            if (typeof thresholds[tier.key] === "number" && celsius >= thresholds[tier.key]) {
                return tier;
            }
        }
        return NORMAL_TIER;
    }

    /** Decode the `vcgencmd get_throttled` bitmask. Returns null when absent/invalid. */
    function decodeThrottled(value) {
        if (!Number.isSafeInteger(value) || value < 0 || value > 0xFFFFFFFF) return null;
        const bit = n => Math.floor(value / 2 ** n) % 2 === 1;
        return {
            raw: value,
            underVoltage: bit(0),
            freqCapped: bit(1),
            throttled: bit(2),
            softTempLimit: bit(3),
            underVoltageOccurred: bit(16),
            freqCappedOccurred: bit(17),
            throttledOccurred: bit(18),
            softTempLimitOccurred: bit(19)
        };
    }

    function isValidThrottled(value) {
        return value == null || decodeThrottled(value) !== null;
    }

    const CRITICAL_TIER = TIERS.find(tier => tier.key === "critical");

    /**
     * Full display assessment for a device: the color tier from its thresholds,
     * raised to at least "critical" when the firmware reports it is throttling or
     * at its soft temperature limit right now (whatever the model or config.txt says).
     */
    function assess(device, config) {
        const { thresholds, profile } = resolveThresholds(device, config);
        let tier = getTier(device.celsius, thresholds);
        const throttle = decodeThrottled(device && device.throttled);
        const thermalThrottling = Boolean(throttle && (throttle.throttled || throttle.softTempLimit));
        // TIERS is hottest-first, so a larger index (or NORMAL_TIER's -1) is cooler than critical.
        const index = TIERS.indexOf(tier);
        if (thermalThrottling && (index === -1 || index > TIERS.indexOf(CRITICAL_TIER))) {
            tier = CRITICAL_TIER;
        }
        return { tier, thresholds, profile, throttle, thermalThrottling };
    }

    /** Short flags for the current firmware state, e.g. ["THR", "UV"]. */
    function throttleFlags(throttle) {
        if (!throttle) return [];
        const flags = [];
        if (throttle.throttled || throttle.softTempLimit || throttle.freqCapped) flags.push({ code: "THR", title: "CPU is being throttled now" });
        if (throttle.underVoltage) flags.push({ code: "UV", title: "Under-voltage detected now (check the power supply)" });
        return flags;
    }

    return {
        TIERS,
        NORMAL_TIER,
        PROFILES,
        DEFAULT_THRESHOLDS,
        parsePiModel,
        getProfileName,
        resolveThresholds,
        getTier,
        decodeThrottled,
        isValidThrottled,
        assess,
        throttleFlags
    };
}));
