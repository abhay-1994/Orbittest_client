// Registers @testing-library/jest-dom matchers (toBeInTheDocument, etc.) on Vitest's
// expect. Safe to load for node-environment tests too — it only augments the matchers.
import "@testing-library/jest-dom/vitest";
