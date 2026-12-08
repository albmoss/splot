import audioUrl from "./demo-assets/sciana_audio.jpg";
import betonUrl from "./demo-assets/brutalizm_mediolan.jpg";
import chromUrl from "./demo-assets/chrom_lakier.jpg";
import lawaUrl from "./demo-assets/lampa_lawa.jpg";
import macUrl from "./demo-assets/macintosh_classic.jpg";
import skylineUrl from "./demo-assets/skyline_r32.jpg";
import sneakersUrl from "./demo-assets/sneakersy_noc.jpg";
import tokioUrl from "./demo-assets/tokio_deszcz.jpg";

export const DEMO_IMAGE_URLS = {
  mac: macUrl,
  lawa: lawaUrl,
  skyline: skylineUrl,
  sneakers: sneakersUrl,
  beton: betonUrl,
  chrom: chromUrl,
  tokio: tokioUrl,
  audio: audioUrl,
} as const;
