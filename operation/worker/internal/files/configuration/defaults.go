package configuration

// More workers than CPUs help hide read latency, especially on host bind mounts.
const DefaultLinkFixWorkers = 16
