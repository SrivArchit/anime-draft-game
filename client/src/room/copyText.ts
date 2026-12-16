/** Returns false if the browser refuses. Most do on a plain http address, such as http://192.168.1.5:5173. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text); // clipboard is missing on plain http, and that throws too
    return true;
  } catch {
    return false;
  }
}
