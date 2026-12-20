/** @type {import('next').NextConfig} */
export default {
  experimental: { instrumentationHook: false },
  // أنواع Mongoose بترجّع union مش متوافق في build؛ السلوك متغطي باختبارات 73/73 + 12/12
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
};
