<?php

declare(strict_types=1);

namespace Drupal\scolta_views_demo\Controller;

use Drupal\Core\Controller\ControllerBase;
use Drupal\Core\Database\Connection;
use Drupal\Core\Extension\ModuleExtensionList;
use Drupal\scolta_views\ScoltaIndex;
use Drupal\views\Views;
use Symfony\Component\HttpFoundation\Request;

/**
 * Runs the same listings through the SQL views and the Scolta view.
 *
 * The rows of the SQL page and its AJAX twin are computed here; the Scolta
 * rows in the browser, which compares all three. ?random=50&seed=7 adds 50
 * random listings, at most 200.
 */
class CompareController extends ControllerBase {

  public function __construct(
    protected Connection $database,
    protected ScoltaIndex $index,
    protected ModuleExtensionList $moduleList,
  ) {}

  /**
   * Builds the comparison table.
   */
  public function __invoke(Request $request): array {
    $tags = $this->database->query("SELECT d.name, COUNT(*) AS uses FROM {taxonomy_term_field_data} d
      INNER JOIN {node__field_tags} t ON t.field_tags_target_id = d.tid
      GROUP BY d.tid, d.name ORDER BY uses DESC, d.tid")->fetchCol();
    $listings = $this->fixedListings($tags);
    if ($count = min($request->query->getInt('random'), 200)) {
      mt_srand($request->query->getInt('seed', 1));
      $categories = $this->database->query("SELECT name FROM {taxonomy_term_field_data} WHERE vid = 'category'")->fetchCol();
      for ($i = 0; $i < $count; $i++) {
        $listings[] = $this->randomListing($tags, $categories);
      }
    }

    $rows = [];
    foreach ($listings as $i => &$listing) {
      $listing['sql'] = $this->runSql($listing, 'page_1');
      $listing['sqlAjax'] = $this->runSql($listing, 'page_ajax');
      $listing['spec'] = $this->compileScolta($listing);
      $rows[] = [
        $i + 1,
        $listing['label'],
        $listing['sql']['total'],
        '',
        implode(' ', $listing['sql']['ids']),
        $listing['sqlAjax'] === $listing['sql'] ? $this->t('same') : implode(' ', $listing['sqlAjax']['ids']),
        '',
        '',
      ];
    }

    return [
      'summary' => [
        '#type' => 'html_tag',
        '#tag' => 'p',
        '#attributes' => ['data-compare-summary' => ''],
        '#value' => $this->t('Running the Scolta listings in the browser…'),
      ],
      'table' => [
        '#type' => 'table',
        '#header' => [
          '#',
          $this->t('Listing'),
          $this->t('SQL total'),
          $this->t('Scolta total'),
          $this->t('SQL node IDs'),
          $this->t('SQL AJAX node IDs'),
          $this->t('Scolta node IDs'),
          $this->t('Result'),
        ],
        '#rows' => $rows,
        '#attributes' => ['data-compare' => ''],
      ],
      '#attached' => [
        'library' => ['scolta_views_demo/compare'],
        'drupalSettings' => [
          'scoltaViewsCompare' => [
            'listing' => base_path() . $this->moduleList->getPath('scolta_views') . '/js/listing.js',
            'index' => ['url' => $this->index->url(), 'hash' => $this->index->ensureSortsFile()],
            'listings' => array_map(fn($listing) => [
              'spec' => $listing['spec'],
              'sql' => $listing['sql'],
              'sqlAjax' => $listing['sqlAjax'],
            ], $listings),
          ],
        ],
      ],
      '#cache' => ['max-age' => 0],
    ];
  }

  /**
   * The listings every run checks.
   *
   * @param string[] $tags
   *   Tag names, most used first.
   */
  protected function fixedListings(array $tags): array {
    $listing = fn(string $label, array $values) => $values + [
      'label' => $label,
      'tags' => [],
      'operator' => 'and',
      'category' => NULL,
      'promoted' => NULL,
      'sort' => 'created',
      'order' => 'DESC',
      'page' => 0,
    ];
    return [
      $listing('No filters, newest first', []),
      $listing('No filters, title A to Z', ['sort' => 'title', 'order' => 'ASC']),
      $listing('No filters, page 200', ['page' => 199]),
      $listing("Popular tag \"$tags[0]\"", ['tags' => [$tags[0]]]),
      $listing('Rare tag "' . end($tags) . '"', ['tags' => [end($tags)]]),
      $listing("Tags \"$tags[0]\" and \"$tags[1]\"", ['tags' => [$tags[0], $tags[1]]]),
      $listing('Category Astronomy, oldest first', ['category' => 'Astronomy', 'order' => 'ASC']),
      $listing('Promoted, title Z to A', ['promoted' => TRUE, 'sort' => 'title']),
      $listing("Tag \"$tags[2]\", category Science, promoted", [
        'tags' => [$tags[2]],
        'category' => 'Science',
        'promoted' => TRUE,
      ]),
      $listing("Popular tag \"$tags[0]\", page 3, title A to Z", [
        'tags' => [$tags[0]],
        'sort' => 'title',
        'order' => 'ASC',
        'page' => 2,
      ]),
    ];
  }

  /**
   * A listing with random filters, sort and page.
   */
  protected function randomListing(array $tags, array $categories): array {
    $picked = [];
    for ($n = mt_rand(0, 2); $n > 0; $n--) {
      // Most draws come from the 50 most used tags, so that pairs still match.
      $picked[] = $tags[mt_rand(0, mt_rand(0, 3) ? min(49, count($tags) - 1) : count($tags) - 1)];
    }
    $listing = [
      'tags' => array_values(array_unique($picked)),
      'operator' => mt_rand(0, 1) ? 'or' : 'and',
      'category' => mt_rand(0, 1) ? $categories[mt_rand(0, count($categories) - 1)] : NULL,
      'promoted' => [NULL, NULL, TRUE, FALSE][mt_rand(0, 3)],
      'sort' => mt_rand(0, 1) ? 'created' : 'title',
      'order' => mt_rand(0, 1) ? 'ASC' : 'DESC',
      'page' => mt_rand(0, 3) ? 0 : mt_rand(1, 5),
    ];
    $listing['label'] = json_encode($listing, JSON_UNESCAPED_UNICODE);
    return $listing;
  }

  /**
   * Runs the listing through a display of the SQL view.
   *
   * @return array{total: int, ids: int[]}
   *   The number of matching nodes and the node IDs on the page.
   */
  protected function runSql(array $listing, string $display): array {
    $tids = fn(string $vid, array $names) => $names ? $this->database
      ->query('SELECT tid FROM {taxonomy_term_field_data} WHERE vid = :vid AND name IN (:names[])', [
        ':vid' => $vid,
        ':names[]' => $names,
      ])
      ->fetchCol() : [];
    $view = Views::getView('articles_sql');
    $view->setDisplay($display);
    $view->setHandlerOption($display, 'filter', 'field_tags_target_id', 'operator', $listing['operator']);
    // "Any of" joins the tags once per match, which lists an article with
    // two of them twice. The view's own "all of" needs no DISTINCT, which
    // is slow on a large table.
    $view->initQuery();
    $view->getQuery()->options['distinct'] = $listing['operator'] === 'or';
    $view->setExposedInput([
      'tags' => $tids('tags', $listing['tags']),
      'category' => $tids('category', array_filter([$listing['category']]))[0] ?? 'All',
    ] + $this->commonInput($listing));
    $view->setCurrentPage($listing['page']);
    $view->get_total_rows = TRUE;
    $view->execute();
    return [
      'total' => (int) $view->total_rows,
      'ids' => array_map(fn($row) => (int) $row->nid, $view->result),
    ];
  }

  /**
   * Compiles the listing through the Scolta view, without running it.
   */
  protected function compileScolta(array $listing): array {
    $view = Views::getView('articles_scolta');
    $view->setDisplay('page_1');
    $view->setHandlerOption('page_1', 'filter', 'tags', 'operator', $listing['operator']);
    $view->setExposedInput([
      'tags' => $listing['tags'],
      'category' => $listing['category'] ?? 'All',
    ] + $this->commonInput($listing));
    $view->setCurrentPage($listing['page']);
    $view->build();
    return $view->query->spec;
  }

  /**
   * The exposed input both views name the same way.
   */
  protected function commonInput(array $listing): array {
    return [
      'promoted' => $listing['promoted'] === NULL ? 'All' : (string) (int) $listing['promoted'],
      'sort_by' => $listing['sort'],
      'sort_order' => $listing['order'],
    ];
  }

}
