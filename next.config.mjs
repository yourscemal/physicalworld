/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    remotePatterns: [
      // NASA GIBS / Worldview satellite snapshots
      { protocol: "https", hostname: "wvs.earthdata.nasa.gov" },
      { protocol: "https", hostname: "gibs.earthdata.nasa.gov" },
    ],
  },
};

export default nextConfig;
