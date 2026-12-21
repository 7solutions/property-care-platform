import { unregisterDevice } from "@/lib/field/push";

/**
 * Removes this phone from push with its secret (x-device-secret), without a session: the app
 * sends it at sign-out, or later if it was offline. Always 204.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ installationId: string }> },
) {
  return unregisterDevice(request, (await params).installationId);
}
