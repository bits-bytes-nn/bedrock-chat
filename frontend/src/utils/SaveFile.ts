interface WindowWithFileSaveAPI {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<FileSystemFileHandle>;
}

const downloadWithLink = (blob: Blob, fileName: string) => {
  const downloadLink = document.createElement('a');
  downloadLink.download = fileName;
  downloadLink.href = window.URL.createObjectURL(blob);
  downloadLink.click();
  window.URL.revokeObjectURL(downloadLink.href);
};

/**
 * Save text as a file: with the save dialog where the browser has one, else
 * (or when the dialog cannot open, as after a slow request) as a download.
 * A cancelled dialog is not an error.
 */
export const saveTextFile = async (
  text: string,
  fileName: string,
  type: string
): Promise<void> => {
  const blob = new Blob([text], { type });
  const savePicker = (window as Window & WindowWithFileSaveAPI)
    .showSaveFilePicker;
  if (savePicker) {
    try {
      const handle = await savePicker({ suggestedName: fileName });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        return;
      }
      // For example SecurityError: the click that asked is too long ago.
      console.error('Failed to save with the save dialog:', error);
    }
  }
  downloadWithLink(blob, fileName);
};
