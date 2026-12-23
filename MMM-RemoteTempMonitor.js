/**
 * MMM-RemoteTempMonitor
 * MagicMirror module to display CPU temperatures from remote devices
 *
 * By mrjrask
 * MIT Licensed
 */

Module.register("MMM-RemoteTempMonitor", {
    defaults: {
        port: 9876,                    // UDP port to listen on
        updateInterval: 5000,          // How often to refresh display (ms)
        maxDeviceAge: 30000,          // Remove devices not seen for this long (ms)
        statusMaxDeviceAge: 1200000,   // Status broadcasts default to every ten minutes
        cleanupInterval: 10000,       // How often to check for stale devices (ms)
        maxDevices: 256,               // Maximum remote identities per packet type
        maxPacketAge: 120000,          // Signed-packet clock tolerance (ms)
        showFahrenheit: true,         // Show Fahrenheit temperature
        showCelsius: true,            // Show Celsius temperature
        sortBy: "temperature",        // Sort by: "hostname" or "temperature"
        devicesPerPage: 9,            // Devices to show per page
        pageTransitionSpeed: 1000,    // Fade transition duration (ms)
        monitorLocalHost: false,       // Include MagicMirror host temperature when available
        showLastSeen: false,          // Show last update age
        showIpAddress: false,         // Show source IP address
        sharedSecret: "",             // Optional shared secret for authenticated UDP packets
        tempsEndpointPath: "/temps",   // HTTP endpoint exposing the latest received temperature data on MagicMirror
        aggregatePort: 9877,            // Dedicated HTTP port that rebroadcasts the aggregate snapshot
        aggregateHost: "127.0.0.1",   // Use 0.0.0.0 with snapshotToken for remote clients
        snapshotToken: "",             // Bearer token for remote HTTP snapshot access
        aggregateEndpointPath: "/temps", // HTTP path for the dedicated aggregate endpoint
        latestServiceVersion: "",      // Override the expected remote-service version (defaults to remote-service/VERSION)
        showServiceUpdateDot: true,    // Show a red dot before devices running an outdated remote-service

        showThrottleFlags: true,       // Show THR / UV badges when a Pi reports throttling or under-voltage now

        // Pick color thresholds per device from its reported Pi model or platform
        // (see lib/thermal.js). Set false to use tempThresholds for every device.
        modelAwareThresholds: true,
        // Optional partial overrides, keyed by pi_model ("3B+", "4", "CM4", ...) or
        // platform ("macOS", "Windows"), and by hostname. Later wins: model, then host.
        tempThresholdsByModel: {},
        tempThresholdsByHost: {},

        // Temperature thresholds for color coding (in Celsius). Each value is the
        // temperature at which that color starts; below `warm` is green. This is
        // the Raspberry Pi 4/5 scale (soft throttle at 80C, hard limit 85C) and the
        // fallback for devices whose model is unknown. Pi 3B+/3A+ (soft limit 60C)
        // and Mac/Windows hosts get their own built-in scales.
        tempThresholds: {
            warm: 50,        // 50-55: lime
            warmer: 55,      // 55-60: yellow
            hot: 60,         // 60-65: amber
            hotter: 65,      // 65-70: orange
            veryHot: 70,     // 70-75: red-orange
            severe: 75,      // 75-80: red
            critical: 80,    // 80-85: purple (pulsing)
            extreme: 85      // 85+: magenta (fast pulse)
        }
    },

    start: function() {
        Log.info("Starting module: " + this.name);
        this.devices = [];
        this.loaded = false;
        this.currentPage = 0;
        this.totalPages = 1;
        this.isTransitioning = false;
        this.pendingFadeIn = false;
        this.wrapperElement = null;
        this.pageRotationTimer = null;
        this.pageTransitionTimer = null;
        this.startPageRotation();
        this.sendSocketNotification("CONFIG", this.config);
    },

    suspend: function() {
        clearTimeout(this.pageTransitionTimer);
        this.pageTransitionTimer = null;
        this.isTransitioning = false;
        if (this.wrapperElement) this.wrapperElement.classList.remove("is-fading");
        clearInterval(this.pageRotationTimer);
        this.pageRotationTimer = null;
    },

    resume: function() {
        this.startPageRotation();
    },

    getStyles: function() {
        return ["MMM-RemoteTempMonitor.css"];
    },

    getScripts: function() {
        return [this.file("lib/thermal.js")];
    },

    socketNotificationReceived: function(notification, payload) {
        if (notification === "TEMPERATURE_UPDATE") {
            this.devices = payload;
            const wasLoaded = this.loaded;
            this.loaded = true;
            const fadeSpeed = wasLoaded ? 0 : this.config.pageTransitionSpeed;
            this.updateDom(fadeSpeed);
        } else if (notification === "STATUS_UPDATE") {
            this.sendNotification("REMOTE_TEMP_STATUS_UPDATE", payload);
        }
    },

    getDom: function() {
        const wrapper = document.createElement("div");
        wrapper.className = "mmm-remote-temp-monitor";
        wrapper.style.setProperty("--page-fade-duration", `${this.config.pageTransitionSpeed}ms`);
        this.wrapperElement = wrapper;

        if (this.pendingFadeIn) {
            wrapper.classList.add("is-fading");
            this.pendingFadeIn = false;
            setTimeout(() => {
                if (this.wrapperElement === wrapper) {
                    wrapper.classList.remove("is-fading");
                }
            }, 0);
        }

        // Show loading message if no data yet
        if (!this.loaded) {
            wrapper.textContent = "Loading temperature monitors...";
            wrapper.className += " dimmed light small";
            return wrapper;
        }

        // Show message if no devices found
        if (this.devices.length === 0) {
            wrapper.textContent = "No temperature monitors found";
            wrapper.className += " dimmed light small";
            return wrapper;
        }

        // Sort devices
        const sortedDevices = this.sortDevices(this.devices);
        const devicesPerPage = this.getDevicesPerPage();
        const shouldPaginate = sortedDevices.length > devicesPerPage;
        const totalPages = shouldPaginate
            ? Math.max(1, Math.ceil(sortedDevices.length / devicesPerPage))
            : 1;
        this.totalPages = totalPages;
        if (this.currentPage >= totalPages) {
            this.currentPage = 0;
        }

        const startIndex = this.currentPage * devicesPerPage;
        const pageDevices = sortedDevices.slice(startIndex, startIndex + devicesPerPage);

        // Create table
        const table = document.createElement("table");
        table.className = "small";

        // Create header
        const header = document.createElement("thead");
        const headerRow = document.createElement("tr");

        const hostHeader = document.createElement("th");
        hostHeader.textContent = "Device";
        hostHeader.className = "hostname-header";
        headerRow.appendChild(hostHeader);

        const loadHeader = document.createElement("th");
        loadHeader.textContent = "Load";
        loadHeader.className = "load-header";
        loadHeader.title = "System load averages (1, 5, 15 minutes)";
        headerRow.appendChild(loadHeader);

        if (this.config.showCelsius) {
            const celsiusHeader = document.createElement("th");
            celsiusHeader.textContent = "°C";
            celsiusHeader.className = "temp-header";
            headerRow.appendChild(celsiusHeader);
        }

        if (this.config.showFahrenheit) {
            const fahrenheitHeader = document.createElement("th");
            fahrenheitHeader.textContent = "°F";
            fahrenheitHeader.className = "temp-header";
            headerRow.appendChild(fahrenheitHeader);
        }

        if (this.config.showLastSeen) {
            const lastSeenHeader = document.createElement("th");
            lastSeenHeader.textContent = "Last seen";
            lastSeenHeader.className = "metadata-header";
            headerRow.appendChild(lastSeenHeader);
        }

        if (this.config.showIpAddress) {
            const ipHeader = document.createElement("th");
            ipHeader.textContent = "IP";
            ipHeader.className = "metadata-header";
            headerRow.appendChild(ipHeader);
        }

        header.appendChild(headerRow);
        table.appendChild(header);

        // Create body with device rows
        const body = document.createElement("tbody");

        pageDevices.forEach(device => {
            const row = document.createElement("tr");

            // Hostname column
            const hostnameCell = document.createElement("td");
            let displayName = device.hostname;

            // Add Pi model and RAM info if available
            if (device.pi_model && device.pi_ram) {
                displayName += ` (${device.pi_model} | ${device.pi_ram})`;
            } else if (device.pi_model) {
                displayName += ` (${device.pi_model})`;
            } else if (device.pi_ram) {
                displayName += ` (${device.pi_ram})`;
            }

            if (this.config.showServiceUpdateDot && device.serviceUpdateAvailable) {
                const updateDot = document.createElement("span");
                updateDot.className = "service-update-dot";
                updateDot.title = "remote-service update available";
                hostnameCell.appendChild(updateDot);
            }
            hostnameCell.appendChild(document.createTextNode(displayName));
            hostnameCell.className = "hostname";

            const assessment = this.assessDevice(device);
            if (this.config.showThrottleFlags) {
                // Keep both slots in the layout, including when neither flag is active.
                const flags = document.createElement("span");
                flags.className = "throttle-flags";
                ["THR", "UV"].forEach(code => {
                    const flag = assessment.flags.find(flag => flag.code === code);
                    const badge = document.createElement("span");
                    badge.className = `throttle-flag throttle-flag-${code.toLowerCase()}`;
                    badge.textContent = code;
                    if (flag) {
                        badge.title = flag.title;
                    } else {
                        badge.className += " throttle-flag-inactive";
                    }
                    flags.appendChild(badge);
                });
                hostnameCell.appendChild(flags);
            }
            if (device.pi_model_name) {
                hostnameCell.title = device.pi_model_name;
            }
            row.appendChild(hostnameCell);

            const loadCell = document.createElement("td");
            loadCell.className = "load";
            loadCell.textContent = this.formatLoad(device.load);
            loadCell.title = "System load averages (1, 5, 15 minutes)";
            row.appendChild(loadCell);

            // Get temperature color class
            const colorClass = assessment.className;

            // Celsius column
            if (this.config.showCelsius) {
                const celsiusCell = document.createElement("td");
                celsiusCell.textContent = device.celsius.toFixed(1);
                celsiusCell.className = "temperature " + colorClass;
                row.appendChild(celsiusCell);
            }

            // Fahrenheit column
            if (this.config.showFahrenheit) {
                const fahrenheitCell = document.createElement("td");
                fahrenheitCell.textContent = device.fahrenheit.toFixed(1);
                fahrenheitCell.className = "temperature " + colorClass;
                row.appendChild(fahrenheitCell);
            }

            if (this.config.showLastSeen) {
                const lastSeenCell = document.createElement("td");
                lastSeenCell.textContent = this.formatLastSeen(device.lastSeen);
                lastSeenCell.className = "metadata last-seen";
                row.appendChild(lastSeenCell);
            }

            if (this.config.showIpAddress) {
                const ipCell = document.createElement("td");
                ipCell.textContent = device.ip || "unknown";
                ipCell.className = "metadata ip-address";
                row.appendChild(ipCell);
            }

            body.appendChild(row);
        });

        table.appendChild(body);
        wrapper.appendChild(table);

        if (shouldPaginate) {
            wrapper.appendChild(this.buildPaginationDots(totalPages));
        }

        return wrapper;
    },

    formatLoad: function(load) {
        if (!Array.isArray(load) || load.length !== 3 ||
            !load.every(value => typeof value === "number" && Number.isFinite(value) && value >= 0)) {
            return "—";
        }
        return load.map(value => value.toFixed(2)).join(" / ");
    },

    formatLastSeen: function(lastSeen) {
        if (!lastSeen) {
            return "unknown";
        }

        const ageSeconds = Math.max(0, Math.round((Date.now() - lastSeen) / 1000));
        if (ageSeconds < 60) {
            return `${ageSeconds}s ago`;
        }

        const ageMinutes = Math.round(ageSeconds / 60);
        return `${ageMinutes}m ago`;
    },

    getThermal: function() {
        if (typeof RemoteTempThermal !== "undefined") return RemoteTempThermal;
        if (typeof require === "function") {
            try { return require("./lib/thermal"); } catch (err) { /* browser without the script */ }
        }
        return null;
    },

    // Color class plus firmware flags for one device, using its model's thermal profile.
    assessDevice: function(device) {
        const thermal = this.getThermal();
        if (!thermal) {
            return { className: this.getTempColorClass(device.celsius), flags: [] };
        }
        const result = thermal.assess(device, this.config);
        return { className: result.tier.className, flags: thermal.throttleFlags(result.throttle) };
    },

    getTempColorClass: function(celsius, device) {
        const thermal = this.getThermal();
        if (thermal) {
            const subject = Object.assign({}, device || {}, { celsius });
            return thermal.assess(subject, this.config).tier.className;
        }
        const thresholds = this.config.tempThresholds;
        const tiers = [
            ["extreme", "temp-extreme"],
            ["critical", "temp-critical"],
            ["severe", "temp-severe"],
            ["veryHot", "temp-very-hot"],
            ["hotter", "temp-hotter"],
            ["hot", "temp-hot"],
            ["warmer", "temp-warmer"],
            ["warm", "temp-warm"]
        ];

        for (const [key, className] of tiers) {
            if (typeof thresholds[key] === "number" && celsius >= thresholds[key]) {
                return className;
            }
        }
        return "temp-normal";
    },

    sortDevices: function(devices) {
        const sorted = [...devices];

        if (this.config.sortBy === "temperature") {
            sorted.sort((a, b) => b.celsius - a.celsius);
        } else {
            // Sort by hostname (default)
            sorted.sort((a, b) => a.hostname.localeCompare(b.hostname));
        }

        return sorted;
    },

    getDevicesPerPage: function() {
        const parsed = parseInt(this.config.devicesPerPage, 10);
        if (Number.isNaN(parsed) || parsed <= 0) {
            return 8;
        }
        return parsed;
    },

    buildPaginationDots: function(totalPages) {
        const dotsWrapper = document.createElement("div");
        dotsWrapper.className = "pagination-dots";

        for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
            const dot = document.createElement("span");
            dot.className = "pagination-dot";
            if (pageIndex === this.currentPage) {
                dot.className += " is-active";
            }
            dotsWrapper.appendChild(dot);
        }

        return dotsWrapper;
    },

    startPageRotation: function() {
        if (this.pageRotationTimer) return;
        const interval = this.config.updateInterval || 5000;
        this.pageRotationTimer = setInterval(() => {
            if (!this.loaded || this.totalPages <= 1) {
                return;
            }
            if (this.isTransitioning) {
                return;
            }
            this.isTransitioning = true;
            const nextPage = (this.currentPage + 1) % this.totalPages;
            const wrapper = this.wrapperElement;
            if (wrapper) {
                wrapper.classList.add("is-fading");
            }
            const fadeDuration = this.config.pageTransitionSpeed;
            this.pageTransitionTimer = setTimeout(() => {
                this.pageTransitionTimer = null;
                this.currentPage = nextPage;
                this.pendingFadeIn = true;
                this.updateDom(0);
                this.isTransitioning = false;
            }, fadeDuration);
        }, interval);
    }
});
