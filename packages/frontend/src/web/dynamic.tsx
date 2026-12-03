import { lazy, Suspense, type ComponentType } from 'react';

export default function dynamic<P extends object>(
  loader: () => Promise<ComponentType<P> | { default: ComponentType<P> }>,
  options?: { ssr?: boolean; loading?: ComponentType }
): ComponentType<P> {
  const Component = lazy(async () => {
    const loaded = await loader();
    return { default: 'default' in loaded ? loaded.default : loaded };
  });
  const Loading = options?.loading;
  const Render = Component as unknown as ComponentType<P>;
  return function Dynamic(props: P) {
    return (
      <Suspense fallback={Loading ? <Loading /> : null}>
        <Render {...props} />
      </Suspense>
    );
  };
}
