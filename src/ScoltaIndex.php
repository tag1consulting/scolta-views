<?php

declare(strict_types=1);

namespace Drupal\scolta_views;

use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\CacheTagsInvalidatorInterface;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\File\FileSystemInterface;
use Drupal\Core\File\FileUrlGeneratorInterface;
use Tag1\Scolta\Index\CborDecoder;
use Tag1\Scolta\Index\FacetIndexWriter;

/**
 * The published Scolta index, and the sorts file this module keeps beside it.
 *
 * Every Scolta build, incremental update and finalize ends by invalidating the
 * scolta_search_index cache tag, so that is when the sorts file is written.
 */
class ScoltaIndex implements CacheTagsInvalidatorInterface {

  public const FORMAT = 'scolta-views-sorts';

  public const VERSION = 1;

  /**
   * Each dimension's sorted values, per index hash.
   *
   * @var array<string, array<string, string[]>>
   */
  protected array $values = [];

  public function __construct(
    protected ConfigFactoryInterface $configFactory,
    protected FileSystemInterface $fileSystem,
    protected FileUrlGeneratorInterface $fileUrlGenerator,
  ) {}

  /**
   * {@inheritdoc}
   */
  public function invalidateTags(array $tags): void {
    if (in_array('scolta_search_index', $tags, TRUE)) {
      $this->ensureSortsFile();
    }
    // The Views data lists the mapped dimensions.
    if (in_array('config:scolta.settings', $tags, TRUE)) {
      Cache::invalidateTags(['views_data']);
    }
  }

  /**
   * The pf_meta hash of the published index, or NULL when there is none.
   */
  public function hash(): ?string {
    $entry = @file_get_contents($this->directory() . '/pagefind-entry.json');
    return $entry === FALSE ? NULL : (json_decode($entry, TRUE)['languages']['en']['hash'] ?? NULL);
  }

  /**
   * The URL the browser fetches index files from, with a trailing slash.
   */
  public function url(): string {
    return $this->fileUrlGenerator->generateString($this->uri()) . '/';
  }

  /**
   * Writes the sorts file for the published index if it is missing.
   *
   * After writing one, it removes the sorts files whose pf_meta is gone: a
   * full build replaces the whole directory, but an incremental update
   * renames files in place. A sorts file whose pf_meta is still there is
   * kept, since a build may have published it since this hash was read.
   *
   * @return string|null
   *   The pf_meta hash, or NULL when no index is published.
   */
  public function ensureSortsFile(): ?string {
    $hash = $this->hash();
    if ($hash === NULL) {
      return NULL;
    }
    $dir = $this->directory();
    $path = "$dir/scolta-views.$hash.sorts";
    if (file_exists($path)) {
      return $hash;
    }
    $tmp = $this->fileSystem->tempnam($dir, 'scolta-views');
    file_put_contents($tmp, gzencode(static::encodeSorts($hash, CborDecoder::decodeArtifact("$dir/pagefind.$hash.pf_meta"))));
    rename($tmp, $path);
    chmod($path, 0644);
    foreach ($this->fileSystem->scanDirectory($dir, '/^scolta-views\.(.+)\.sorts$/', ['recurse' => FALSE]) as $sorts) {
      $metaHash = substr($sorts->filename, strlen('scolta-views.'), -strlen('.sorts'));
      if (!file_exists("$dir/pagefind.$metaHash.pf_meta")) {
        unlink($sorts->uri);
      }
    }
    return $hash;
  }

  /**
   * Encodes pf_meta's sorts table as the sorts file body.
   *
   * A JSON header line naming each field and how many pages have a value for
   * it, then per field that many varint page ordinals in ascending order of
   * value, ties in page order.
   *
   * @param string $hash
   *   The pf_meta hash.
   * @param array $meta
   *   Decoded pf_meta: [version, pages, index chunks, filters, sorts, meta
   *   fields].
   */
  public static function encodeSorts(string $hash, array $meta): string {
    $fields = [];
    $body = '';
    foreach ($meta[4] as [$field, $ordinals]) {
      $fields[] = [$field, count($ordinals)];
      foreach ($ordinals as $ordinal) {
        while ($ordinal >= 0x80) {
          $body .= chr($ordinal & 0x7f | 0x80);
          $ordinal >>= 7;
        }
        $body .= chr($ordinal);
      }
    }
    return json_encode([
      'format' => static::FORMAT,
      'version' => static::VERSION,
      'indexHash' => $hash,
      'pageCount' => count($meta[1]),
      'fields' => $fields,
    ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n" . $body;
  }

  /**
   * The values of a filter dimension in the published index, sorted.
   *
   * Read from the facet file's header line alone, once per request.
   *
   * @return string[]
   *   The values, or an empty array when the index or dimension is missing.
   */
  public function values(string $dimension): array {
    $hash = $this->hash();
    if ($hash === NULL) {
      return [];
    }
    if (!isset($this->values[$hash])) {
      $file = @gzopen($this->directory() . '/' . FacetIndexWriter::filename($hash), 'r');
      if ($file === FALSE) {
        return [];
      }
      $header = json_decode(gzgets($file), TRUE);
      gzclose($file);
      $this->values[$hash] = array_map(function (array $values): array {
        $values = array_map('strval', array_column($values, 0));
        natcasesort($values);
        return array_values($values);
      }, $header['values']);
    }
    return $this->values[$hash][$dimension] ?? [];
  }

  /**
   * The index directory's stream wrapper URI.
   */
  protected function uri(): string {
    return $this->configFactory->get('scolta.settings')->get('pagefind.output_dir') . '/pagefind';
  }

  /**
   * The index directory on disk.
   */
  protected function directory(): string {
    return $this->fileSystem->realpath($this->uri()) ?: $this->uri();
  }

}
