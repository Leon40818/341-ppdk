import { DemoApi, SeedError, waitUntilReady } from "./api.mjs";

try {
  await waitUntilReady();
  const primary = new DemoApi();
  const secondary = new DemoApi();
  const secondaryPassword = process.env.PPDK_DEMO_PASSWORD_B;
  if (!secondaryPassword) throw new SeedError("The secondary demo teacher password is missing.");
  const first = await primary.login();
  const second = await secondary.login("341-ppdK-b", secondaryPassword);
  if (first.teacherId === second.teacherId) {
    throw new SeedError("The two demo logins returned the same teacher identity.");
  }
  await primary.logout();
  await secondary.logout();
  console.log("Verified two distinct demo teacher sessions.");
} catch (error) {
  console.error(error instanceof SeedError ? error.message : "The demo login check could not reach the backend.");
  process.exitCode = 1;
}
