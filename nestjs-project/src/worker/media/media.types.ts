export interface ProbeResult {
  /** ffprobe `format_name` split on commas, e.g. `['mov', 'mp4', ...]`. */
  formatNames: string[];
  /** `null` when neither the container nor the video stream reports it. */
  durationSeconds: number | null;
  video?: { codec: string; width: number; height: number };
  audio?: { codec: string };
}
