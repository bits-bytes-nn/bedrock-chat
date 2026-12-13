interface WindowWithFileSaveAPI {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<FileSystemFileHandle>;
}

/** Save text as a file: with the save dialog where the browser has one. */
export const saveTextFile = async (
  text: string,
  fileName: string,
  type: string
): Promise<void> => {
  const blob = new Blob([text], { type });
  try {
    // Modern browsers - Using File System Access API
    const savePicker = (window as Window & WindowWithFileSaveAPI).showSaveFilePicker;
    if (savePicker) {
      try {
        const handle = await savePicker({ suggestedName: fileName });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } catch (err: any) {
        // User cancelled the save dialog or other error
        if (err.name !== 'AbortError') {
          console.error('Failed to save file:', err);
        }
        return;
      }
    }

    // Fallback for older browsers
    const downloadLink = document.createElement('a');
    downloadLink.download = fileName;
    downloadLink.href = window.URL.createObjectURL(blob);
    downloadLink.click();
    window.URL.revokeObjectURL(downloadLink.href);
  } catch (error) {
    console.error('Failed to download file:', error);
  }
};
