<?php

declare(strict_types=1);

namespace Drupal\Tests\scolta_views\Kernel;

use Drupal\Component\Utility\NestedArray;
use Drupal\Core\Cache\Cache;
use Drupal\Core\File\FileSystemInterface;
use Drupal\KernelTests\KernelTestBase;
use Drupal\scolta_views\ScoltaIndex;
use Drupal\views\Entity\View;
use Drupal\views\ViewExecutable;
use Drupal\views\Views;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Tag1\Scolta\Index\CborEncoder;
use Tag1\Scolta\Index\IndexMetadataWriter;

/**
 * Compiles views on the Scolta index into listing specs, or refuses them.
 *
 * @group scolta_views
 */
#[RunTestsInSeparateProcesses]
class ScoltaViewTest extends KernelTestBase {

  /**
   * {@inheritdoc}
   */
  protected static $modules = ['system', 'user', 'views', 'scolta', 'scolta_views'];

  /**
   * The published index directory.
   */
  protected string $dir = 'public://scolta-pagefind/pagefind';

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    // The index is read with gzopen() and written with rename(), which need
    // a real directory rather than the virtual one kernel tests get.
    $this->setSetting('file_public_path', $this->container->get('file_system')->getTempDirectory() . '/' . $this->databasePrefix);
    $this->installConfig(['scolta']);
    $this->config('scolta.settings')->set('field_mappings', [
      'sortable' => ['created' => 'created'],
      'filters' => ['field_tags' => 'tags', 'field_category' => 'category'],
    ])->save();
    $this->publishIndex(['created' => [0 => '300', 1 => '100', 2 => '200']]);
  }

  /**
   * {@inheritdoc}
   */
  protected function tearDown(): void {
    $this->container->get('file_system')->deleteRecursive('public://');
    parent::tearDown();
  }

  /**
   * Writes a three page index the way a Scolta build does.
   */
  protected function publishIndex(array $sortFields): string {
    $this->container->get('file_system')->prepareDirectory($this->dir, FileSystemInterface::CREATE_DIRECTORY);
    return (new IndexMetadataWriter(new CborEncoder()))->write(
      $this->dir,
      array_map(fn($hash) => ['fragmentHash' => $hash, 'wordCount' => 1], ['en_a', 'en_b', 'en_c']),
      [
        'language' => ['en' => [0, 1, 2]],
        'tags' => ['red' => [0, 1], 'blue' => [1, 2]],
        'category' => ['a' => [0], 'b' => [1, 2]],
      ],
      $sortFields,
      [],
      [],
      '1.5.1',
    );
  }

  /**
   * A view on the index; $options override the default display's options.
   */
  protected function view(array $options = []): ViewExecutable {
    $defaults = [
      'query' => ['type' => 'scolta'],
      'style' => ['type' => 'scolta_listing'],
      'row' => ['type' => 'fields'],
      'pager' => ['type' => 'full', 'options' => ['items_per_page' => 10, 'total_pages' => 3]],
      'fields' => static::handler('title', 'scolta', ['format' => 'link']),
    ];
    $view = View::create([
      'id' => 'test',
      'base_table' => 'scolta_index',
      'display' => [
        'default' => [
          'id' => 'default',
          'display_plugin' => 'default',
          'display_title' => 'Default',
          'position' => 0,
          'display_options' => NestedArray::mergeDeep($defaults, $options),
        ],
      ],
    ]);
    return Views::executableFactory()->get($view);
  }

  /**
   * Handler configuration, keyed by its ID as a display option lists it.
   */
  protected static function handler(string $field, string $plugin, array $options = [], string $table = 'scolta_index'): array {
    return [$field => ['id' => $field, 'table' => $table, 'field' => $field, 'plugin_id' => $plugin] + $options];
  }

  /**
   * A filter on a dimension; exposed when an identifier is given.
   */
  protected static function filter(string $dimension, string $operator, array $values, ?string $identifier = NULL): array {
    return static::handler($dimension, 'scolta', [
      'operator' => $operator,
      'value' => array_combine($values, $values),
      'exposed' => $identifier !== NULL,
      'expose' => ['identifier' => $identifier, 'operator_id' => "{$dimension}_op", 'multiple' => TRUE],
    ]);
  }

  /**
   * Filters, the sort, the pager and the fields become the spec.
   */
  public function testSpec(): void {
    $view = $this->view([
      'filters' => static::filter('tags', 'and', ['red', 'blue']) + static::filter('category', 'or', [], 'cat'),
      'sorts' => static::handler('created', 'standard', ['order' => 'DESC']),
    ]);
    $this->assertSame([], $view->validate());

    $view->setExposedInput(['cat' => ['b']]);
    $view->setCurrentPage(2);
    $view->build();
    $spec = $view->query->spec;

    $this->assertSame([
      ['dimension' => 'tags', 'operator' => 'and', 'values' => ['red', 'blue'], 'identifier' => NULL],
      ['dimension' => 'category', 'operator' => 'or', 'values' => ['b'], 'identifier' => 'cat'],
    ], $spec['filters']);
    $this->assertSame([['dimension' => 'category', 'operator' => 'or', 'identifier' => 'cat']], $spec['exposedFilters']);
    $this->assertSame(['field' => 'created', 'order' => 'desc'], $spec['sort']);
    $this->assertSame(['type' => 'full', 'itemsPerPage' => 10, 'offset' => 0, 'page' => 2, 'totalPages' => 3], $spec['pager']);
    $this->assertSame([['id' => 'title', 'label' => '', 'source' => 'meta', 'key' => 'title', 'format' => 'link']], $spec['fields']);
  }

  /**
   * The visitor's choice among exposed sorts becomes the one sort.
   */
  public function testExposedSortChoice(): void {
    $sort = fn(string $field) => static::handler($field, 'standard', [
      'order' => 'DESC',
      'exposed' => TRUE,
      'expose' => ['label' => $field, 'field_identifier' => $field],
    ]);
    $view = $this->view([
      'exposed_form' => ['type' => 'basic', 'options' => ['expose_sort_order' => TRUE]],
      'sorts' => $sort('created') + $sort('date'),
    ]);
    $this->assertSame([], $view->validate());

    $view->setExposedInput(['sort_by' => 'date', 'sort_order' => 'ASC']);
    $view->build();
    $this->assertSame(['field' => 'date', 'order' => 'asc'], $view->query->spec['sort']);
    $this->assertSame(['created' => 'created', 'date' => 'date'], $view->query->spec['exposedSorts']);
  }

  /**
   * What the browser cannot do is refused when the view is validated.
   */
  #[DataProvider('unsupported')]
  public function testUnsupported(array $options, string $message): void {
    $errors = array_map('strval', $this->view($options)->validate()['default'] ?? []);
    $this->assertContains('Display "Default": ' . $message, $errors, implode("\n", $errors));
  }

  /**
   * Display options the listing cannot honour, and what the builder is told.
   */
  public static function unsupported(): array {
    return [
      'relationship' => [
        ['relationships' => static::handler('tags', 'standard')],
        'Relationships are not supported. The Scolta index holds one row per page and cannot join anything to it.',
      ],
      'aggregation' => [
        ['group_by' => TRUE],
        'Aggregation is not supported. The browser counts the pages that match; it cannot group or sum them.',
      ],
      'ajax' => [
        ['use_ajax' => TRUE],
        'Use AJAX must be off. The listing already runs in the browser.',
      ],
      'another format' => [
        ['style' => ['type' => 'default']],
        'Use the "Scolta listing" format. Other formats render rows on the server, and the server has none.',
      ],
      'a view mode' => [
        ['row' => ['type' => 'rss_fields']],
        'Show fields. A view mode needs the rendered entity, and the browser only has the indexed fragment.',
      ],
      'all items' => [
        ['pager' => ['type' => 'none']],
        'Use a pager or a fixed number of items. Every row on screen loads its own fragment file, so listing all items does not scale.',
      ],
      'a pager of zero items, which lists all' => [
        ['pager' => ['type' => 'some', 'options' => ['items_per_page' => 0]]],
        'Use a pager or a fixed number of items. Every row on screen loads its own fragment file, so listing all items does not scale.',
      ],
      'OR across dimensions' => [
        [
          'filters' => static::filter('tags', 'or', ['red']) + static::filter('category', 'or', ['a']),
          'filter_groups' => ['operator' => 'AND', 'groups' => [1 => 'OR']],
        ],
        'Filters can only be combined with AND. Use the "Is one of" operator for alternatives within one dimension.',
      ],
      'two sorts' => [
        ['sorts' => static::handler('created', 'standard') + static::handler('date', 'standard')],
        'Only one sort can apply at a time. Ties keep index order. Remove the other sorts, or expose them all so the visitor picks one.',
      ],
      'a field not in the fragment' => [
        ['fields' => static::handler('nothing', 'custom', [], 'views')],
        'Global: Custom text is not in the Scolta index, so the browser cannot apply it.',
      ],
      'a contextual filter not in the index' => [
        ['arguments' => static::handler('null', 'null', [], 'views')],
        'Global: Null is not in the Scolta index, so the browser cannot apply it.',
      ],
      'an exposed operator' => [
        ['filters' => array_replace_recursive(static::filter('tags', 'or', [], 'tags'), ['tags' => ['expose' => ['use_operator' => TRUE]]])],
        'Scolta index: tags: exposed operators and grouped filters are not supported.',
      ],
      'the result summary' => [
        ['header' => static::handler('result', 'result', [], 'views')],
        'The result summary is rendered on the server, which does not know the total.',
      ],
    ];
  }

  /**
   * A build that replaces pf_meta leaves one sorts file, for its own pf_meta.
   */
  public function testSortsFileFollowsBuilds(): void {
    $index = $this->container->get(ScoltaIndex::class);
    $first = $index->ensureSortsFile();
    $this->assertFileExists("$this->dir/scolta-views.$first.sorts");

    // An incremental update publishes the new pf_meta, then removes the old.
    $second = $this->publishIndex(['created' => [0 => '1', 1 => '3', 2 => '2']]);
    unlink("$this->dir/pagefind.$first.pf_meta");
    Cache::invalidateTags(['scolta_search_index']);

    $this->assertFileDoesNotExist("$this->dir/scolta-views.$first.sorts");
    [$header, $body] = explode("\n", gzdecode(file_get_contents("$this->dir/scolta-views.$second.sorts")), 2);
    $this->assertSame([['created', 3]], json_decode($header, TRUE)['fields']);
    $this->assertSame("\x00\x02\x01", $body);
  }

  /**
   * A sorts file is kept while its pf_meta is published.
   *
   * A render that read the entry before a build published a new pf_meta
   * writes the sorts file for its older hash; the newer one must survive.
   */
  public function testNewerBuildsSortsFileSurvives(): void {
    $index = $this->container->get(ScoltaIndex::class);
    $entry = file_get_contents("$this->dir/pagefind-entry.json");
    $older = $index->ensureSortsFile();
    unlink("$this->dir/scolta-views.$older.sorts");

    $newer = $this->publishIndex(['created' => [0 => '1', 1 => '3', 2 => '2']]);
    $index->ensureSortsFile();
    file_put_contents("$this->dir/pagefind-entry.json", $entry);
    $index->ensureSortsFile();

    $this->assertFileExists("$this->dir/scolta-views.$older.sorts");
    $this->assertFileExists("$this->dir/scolta-views.$newer.sorts");
  }

}
