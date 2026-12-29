import withSvgr from 'next-svgr';
import withBundleAnalyzer from '@next/bundle-analyzer';
import withPlugins from 'next-compose-plugins';
import checkEnv from '@47ng/check-env';
import withImages from 'next-images';
import compact from 'lodash/compact.js';
import {hostname} from 'os';
import {createRequire} from 'module';
import createMDX from '@next/mdx';
import remarkGfm from 'remark-gfm';
import rehypeSlug from 'rehype-slug';
import rehypeHighlight from 'rehype-highlight';
import rehypeRaw from 'rehype-raw';
import { nodeTypes } from '@mdx-js/mdx';
// Removed @code-hike/mdx import to simplify build - using basic syntax highlighting instead


const searchUrlRoot = `/q`;

const ONE_TIME_PATHS = createRequire(import.meta.url)('./src/utils/one-time-paths.json');

checkEnv.default({
  required: [`NEXT_PUBLIC_DEPLOYMENT_URL`, `NEXT_PUBLIC_AUTH_DOMAIN`],
});

const appUrl = process.env.NEXT_PUBLIC_AUTH_DOMAIN;

const IMAGE_HOST_DOMAINS = compact([
  {
    protocol: 'https',
    hostname: `*.cloudfront.net`,
  },
  {
    protocol: 'https',
    hostname: `image.simplecastcdn.com`,
  },
  {
    protocol: 'https',
    hostname: `res.cloudinary.com`,
  },
  {
    protocol: 'https',
    hostname: `app.egghead.io`,
  },
  {
    protocol: 'https',
    hostname: `gravatar.com`,
  },
  {
    protocol: 'https',
    hostname: `image.mux.com`,
  },
  {
    protocol: 'https',
    hostname: `pbs.twimg.com`,
  },
  {
    protocol: 'https',
    hostname: `builder.egghead.io`,
  },
  {
    protocol: 'https',
    hostname: 'avatars.githubusercontent.com',
  },
  {
    protocol: 'https',
    hostname: 'abs.twimg.com',
  },
  {
    protocol: 'https',
    hostname: 'images.unsplash.com',
  },
  {
    protocol: 'https',
    hostname: 'dl.airtable.com',
  },
  {
    protocol: 'https',
    hostname: 'og-image-react-egghead.now.sh',
  },
  {
    protocol: 'https',
    hostname: 'files.stripe.com',
  },
  {
    protocol: 'https',
    hostname: 'media.giphy.com',
  },
  {
    protocol: 'https',
    hostname: 'media.cleanshot.cloud',
  },
]);

// Config redirects run before middleware, including /api/v1 and /graphql.
// The middleware alone answers on the hosts it has closed.
export function excludeClosedHosts(rule) {
  return {
    ...rule,
    missing: [
      ...(rule.missing ?? []),
      {type: 'host', value: 'beta\\.egghead\\.io'},
      {type: 'host', value: '.+\\.vercel\\.app'},
    ],
  };
}

const nextConfig = {
  transpilePackages: ['unist-util-visit', 'react-tweet'],
  reactStrictMode: true,
  experimental: {
    // Webpack in its own process, so its memory is free again before the pages
    // are made. Next only does that by itself without a custom webpack config.
    webpackBuildWorker: true,
    // How many processes make the pages. Each can take more than 2 GB, and the
    // default on our build machine, with 4 cores and 8 GB, is 3.
    cpus: 2,
  },
  pageExtensions: ['js', 'jsx', 'md', 'mdx', 'ts', 'tsx'],
  images: {
    remotePatterns: IMAGE_HOST_DOMAINS,
  },
  async headers() {
    // Pages for one person. A crawler that robots.txt keeps out never sees this.
    return ONE_TIME_PATHS.map((path) => ({
      source: `/${path}/:rest*`,
      headers: [{key: 'X-Robots-Tag', value: 'noindex'}],
    }));
  },
  async redirects() {
    return [
      ...teamRoutes,
      ...rssRoutes,
      ...contentCrudRoutes,
      ...apiRoutes,
      ...contentIndexRoutes,
      ...legacyRoutes,
      ...searchRoutes,
      ...instructorRoutes,
      ...learnRoutes,
    ].map(excludeClosedHosts);
  },
  async rewrites() {
    return [
      {
        source: '/.well-known/vercel/flags',
        destination: '/api/vercel/flags',
      },
    ];
  },
};

const learnRoutes = [
  {
    source: `/learn/data/egghead-content-modeling-with-santity-io`,
    destination: '/content-modeling-and-data-design-with-sanity-io',
    permanent: true,
  },
  {
    source: `/learn/gardening/github-issues-powered-blog`,
    destination: '/github-issues-powered-blog',
    permanent: true,
  },
  {
    source: `/learn/rails-graphql-typescript-react-apollo`,
    destination: '/rails-graphql-typescript-react-apollo',
    permanent: true,
  },
  {
    source: `/learn/next/tailwindcss-dark-mode-nextjs-typography-prose`,
    destination: '/tailwindcss-dark-mode-nextjs-typography-prose',
    permanent: true,
  },
  {
    source: `/learn/javascript/codemods-with-babel-plugins`,
    destination: '/codemods-with-babel-plugins',
    permanent: true,
  },
  {
    source: `/learn/javascript/use-the-intersection-observer-api-for-analytics-events`,
    destination: '/use-the-intersection-observer-api-for-analytics-events',
    permanent: true,
  },
  {
    source: `/learn/javascript/handling-copy-and-paste-in-cypress`,
    destination: '/handling-copy-and-paste-in-cypress',
    permanent: true,
  },
  {
    source: `/learn/ecommerce/build-a-content-management-system-for-an-e-commerce-store-with-nextjs-and-sanity`,
    destination: `/build-cms-for-ecommerce-store-with-nextjs-and-sanity`,
    permanent: true,
  },
  {
    source: `/learn/ecommerce/product-images-that-dont-byte-with-the-nextjs-image-component`,
    destination: `/product-images-that-dont-byte-with-the-nextjs-image-component`,
    permanent: true,
  },
  {
    source: `/learn/javascript/improve-performance-with-the-object-pool-design-pattern-in-javascript`,
    destination: `/object-pool-design-pattern`,
    permanent: true,
  },
  {
    source: `/learn/tailwind/utility-css-with-tailwind-sam-selikoff`,
    destination: `/utility-first-tailwind-css-with-sam-selikoff`,
    permanent: true,
  },
  {
    source: `/learn/understanding-by-design`,
    destination: `/understanding-by-design-in-a-nutshell`,
    permanent: true,
  },
  {
    source: `/learn/understanding-by-design/performance-task-patterns`,
    destination: `/performance-task-patterns`,
    permanent: true,
  },
];

const instructorRoutes = [
  {
    source: `/instructors/:instructor`,
    destination: `${searchUrlRoot}/resources-by-:instructor`,
    permanent: true,
  },
  {
    source: `/instructors/:id/feed`,
    destination: `${appUrl}/instructors/:id/feed`,
    permanent: true,
  },
  {
    source: `/instructors/:instructor/:rest(.+)`,
    destination: `${appUrl}/instructors/:instructor/:rest`,
    permanent: true,
  },
  {source: `/instructors`, destination: searchUrlRoot, permanent: true},
];

const searchRoutes = [
  {source: `/search`, destination: searchUrlRoot, permanent: true},
  {
    source: `/s/:all*`,
    destination: `${appUrl}/s/:all*`,
    permanent: true,
  },
];

const legacyRoutes = [
  {
    source: `/blog/manage-reactive-state-with-solid-js-signals`,
    destination: `/manage-reactive-state-with-solidjs-signals`,
    permanent: true,
  },
  {
    source: `/user/subscription`,
    destination: `/user/membership`,
    permanent: true,
  },
  {
    source: `/user`,
    destination: `/user/membership`,
    permanent: true,
  },
  {
    source: `/membership`,
    destination: `/user`,
    permanent: true,
  },
  {
    source: `/update_billing.html`,
    destination: `${appUrl}/update_billing.html`,
    permanent: true,
  },
  {
    source: `/sitemap.xml.gz`,
    destination: `https://egghead-sitemaps.s3.amazonaws.com/sitemaps/sitemap.xml.gz`,
    permanent: true,
  },
  {
    source: `/oauth/:all*`,
    destination: `${appUrl}/oauth/:all*`,
    permanent: true,
  },
  {
    source: `/production/:all*`,
    destination: `${appUrl}/production/:all*`,
    permanent: true,
  },
  {
    source: `/enhanced_transcripts/:all*`,
    destination: `${appUrl}/enhanced_transcripts/:all*`,
    permanent: true,
  },
  {
    source: `/articles/:all*`,
    destination: `${appUrl}/articles/:all*`,
    permanent: true,
  },
  {
    source: `/transaction_receipt/:all*`,
    destination: `${appUrl}/transaction_receipt/:all*`,
    permanent: true,
  },
  {
    source: `/lesson_uploads/:all*`,
    destination: `${appUrl}/lesson_uploads/:all*`,
    permanent: true,
  },
  {
    source: `/lessons/new`,
    destination: `${appUrl}/lessons/new`,
    permanent: true,
  },
  {
    source: `/watch/:all*`,
    destination: `${appUrl}/watch/:all*`,
    permanent: true,
  },
  {
    source: `/users/:all*`,
    destination: `${appUrl}/users/:all*`,
    permanent: true,
  },
  {
    source: `/koudoku/:all*`,
    destination: `${appUrl}/koudoku/:all*`,
    permanent: true,
  },
  {
    source: `/admin/:all*`,
    destination: `${appUrl}/admin/:all*`,
    permanent: true,
  },
];

const contentIndexRoutes = [
  {
    source: `/articles`,
    destination: `${searchUrlRoot}?type=article`,
    permanent: true,
  },
  // Only the open-source article has an exact replacement. Keep search fallbacks temporary.
  {
    source: `/articles/new-to-angularjs-start-learning-here`,
    destination: `${searchUrlRoot}/angularjs`,
    permanent: false,
  },
  {
    source: `/articles/recording-a-great-coding-screencast`,
    destination: `${searchUrlRoot}?q=screencast`,
    permanent: false,
  },
  {
    source: `/articles/an-introduction-to-the-angularjs-directive-part-1`,
    destination: `${searchUrlRoot}/angularjs`,
    permanent: false,
  },
  {
    source: `/articles/gentle-introduction-to-the-react-flux-architecture`,
    destination: `${searchUrlRoot}/flux`,
    permanent: false,
  },
  {
    source: `/articles/angularjs-core-services-directive-definition-object-and-ui-router-cheat-sheets`,
    destination: `${searchUrlRoot}/angularjs`,
    permanent: false,
  },
  {
    source: `/articles/get-started-contributing-to-javascript-open-source`,
    destination: `/get-started-contributing-to-java-script-open-source~wxufb`,
    permanent: true,
  },
  {
    source: `/articles/mastering-react-on-egghead-io`,
    destination: `${searchUrlRoot}/react`,
    permanent: false,
  },
  {
    source: `/articles/comparing-callbags-to-rxjs-for-reactive-programming`,
    destination: `${searchUrlRoot}/rxjs`,
    permanent: false,
  },
  {
    source: `/articles/async-actions-with-redux-sagas`,
    destination: `${searchUrlRoot}/redux`,
    permanent: false,
  },
  {
    source: `/articles/what-is-state-why-do-i-need-to-manage-it`,
    destination: `${searchUrlRoot}?q=state+management&sortBy=popular`,
    permanent: false,
  },
  {
    source: `/blog`,
    destination: `${searchUrlRoot}?type=article`,
    permanent: true,
  },
  {
    source: `/blog/:slug`,
    destination: `/:slug`,
    permanent: true,
  },
  {
    source: `/podcasts`,
    destination: `${searchUrlRoot}?type=podcast`,
    permanent: true,
  },
  {
    source: `/lessons`,
    destination: `${searchUrlRoot}?type=lesson`,
    permanent: true,
  },
  {
    source: `/browse/:context/:tag`,
    destination: `${searchUrlRoot}/:tag`,
    permanent: true,
  },
  {source: `/browse/:all*`, destination: searchUrlRoot, permanent: true},
  {source: `/browse/:context`, destination: searchUrlRoot, permanent: true},
];

const apiRoutes = [
  {
    source: `/api/v1/:all*`,
    destination: `${appUrl}/api/v1/:all*`,
    permanent: true,
  },
  {
    source: `/graphql`,
    destination: `${appUrl}/graphql`,
    permanent: true,
  },
];

const contentCrudRoutes = [
  {
    source: `/downloads/:title/:rest(.+)`,
    destination: `${appUrl}/downloads/:title/:rest`,
    permanent: true,
  },
  {
    source: `/playlists/new`,
    destination: `${appUrl}/playlists/new`,
    permanent: true,
  },
  {
    source: `/playlists/:title/:rest(.+)`,
    destination: `${appUrl}/playlists/:title/:rest`,
    permanent: true,
  },
  {
    source: `/podcasts/:title/:rest(.+)`,
    destination: `${appUrl}/podcasts/:title/:rest`,
    permanent: true,
  },
];

const teamRoutes = [
  {
    source: `/team/:rest(.+)`,
    destination: `${appUrl}/team/:rest(.+)`,
    permanent: true,
  },
  {
    source: `/invite/:all*`,
    destination: `${appUrl}/invite/:all*`,
    permanent: true,
  },
  {
    source: `/managed_subscriptions/:all*`,
    destination: `${appUrl}/managed_subscriptions/:all*`,
    permanent: true,
  },
  {
    source: `/saml-consume/:all*`,
    destination: `${appUrl}/saml-consume/:all*`,
    permanent: true,
  },
  {
    source: `/saml-login/:all*`,
    destination: `${appUrl}/saml-login/:all*`,
    permanent: true,
  },
  {
    source: `/saml-metadata/:all*`,
    destination: `${appUrl}/saml-metadata/:all*`,
    permanent: true,
  },
  {
    source: `/saml_certificates/:all*`,
    destination: `${appUrl}/saml_certificates/:all*`,
    permanent: true,
  },
];

const rssRoutes = [
  {
    source: `/feed`,
    destination: `${appUrl}/feed`,
    permanent: true,
  },
  {
    source: `/lessons/pro_feed`,
    destination: `${appUrl}/lessons/pro_feed`,
    permanent: true,
  },
  {
    source: `/lessons/feed`,
    destination: `${appUrl}/lessons/feed`,
    permanent: true,
  },
  {
    source: `/courses/:id/course_feed`,
    destination: `${appUrl}/courses/:id/course_feed`,
    permanent: true,
  },
  {
    source: `/playlists/:id/playlist_feed`,
    destination: `${appUrl}/playlists/:id/playlist_feed`,
    permanent: true,
  },
];

const withMDX = createMDX({
  options: {
    remarkPlugins: [remarkGfm],
    rehypePlugins: [[rehypeRaw, { passThrough: nodeTypes }], rehypeSlug, rehypeHighlight],
  },
});

export default withPlugins(
  [
    withBundleAnalyzer({
      enabled: process.env.ANALYZE === `true`,
    }),
    withSvgr,
    withImages(),
    withMDX
  ],
  nextConfig,
);
