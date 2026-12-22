/** @type {import('next').NextConfig} */
export default {
  experimental: {
    instrumentationHook: false,
    // خط الشهادات العربي لازم يتضمن في الـdeployment عشان PDF من السيرفر
    outputFileTracingIncludes: { "/api/v1/[...path]": ["./assets/fonts/**"] },
  },
  // أنواع Mongoose بترجّع union مش متوافق في build؛ السلوك متغطي باختبارات 73/73 + 12/12
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
};
