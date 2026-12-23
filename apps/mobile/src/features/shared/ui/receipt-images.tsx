import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { storageSource, type StorageSource } from '@/lib/authenticated-rest';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

const metrics = horizonLayout.requestsScreen;

export function ReceiptImages({ userId, paths, label }: { userId: string; paths: readonly string[]; label: string }) {
  const [sources, setSources] = useState<Readonly<Record<string, StorageSource>>>({});
  const listed = [...new Set(paths)].join('\n');

  useEffect(() => {
    if (listed === '') return undefined;
    const controller = new AbortController();
    void Promise.all(listed.split('\n').map(path => storageSource(userId, 'material-receipts', path, path, controller.signal).then(source => [path, source] as const)))
      .then(entries => { if (!controller.signal.aborted) setSources(Object.fromEntries(entries)); }, () => undefined);
    return () => controller.abort();
  }, [listed, userId]);

  if (listed === '') return null;
  return (
    <View style={styles.row}>
      {listed.split('\n').map((path, index) => {
        const source = sources[path];
        const name = `${label} ${index + 1}`;
        return source
          ? <Image key={path} accessibilityLabel={name} resizeMode="cover" source={{ uri: source.uri, headers: source.headers }} style={styles.image} />
          : <View key={path} accessibilityLabel={name} style={styles.image} />;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: metrics.photoGap },
  image: { width: metrics.photoSize, height: metrics.photoSize, borderRadius: metrics.photoRadius, backgroundColor: horizonColors.requestsScreen.chipFill },
});
