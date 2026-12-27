// Loaded before Foundry. It opens a desktop window if it sees Electron, which Electron-as-Node still reports.
delete process.versions.electron;
