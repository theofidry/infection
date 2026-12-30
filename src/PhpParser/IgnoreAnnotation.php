<?php
/**
 * This code is licensed under the BSD 3-Clause License.
 *
 * Copyright (c) 2017, Maks Rafalko
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * * Redistributions of source code must retain the above copyright notice, this
 *   list of conditions and the following disclaimer.
 *
 * * Redistributions in binary form must reproduce the above copyright notice,
 *   this list of conditions and the following disclaimer in the documentation
 *   and/or other materials provided with the distribution.
 *
 * * Neither the name of the copyright holder nor the names of its
 *   contributors may be used to endorse or promote products derived from
 *   this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

declare(strict_types=1);

namespace Infection\PhpParser;

use function explode;
use Generator;
use function in_array;
use Infection\Logger\MutationGeneration\MutationGenerationDiagnosticLogger;
use PhpParser\Comment;
use function Pipeline\take;
use const PREG_OFFSET_CAPTURE;
use const PREG_SET_ORDER;
use function Safe\preg_match_all;
use function sprintf;
use function str_ends_with;
use function str_starts_with;
use function strcspn;
use function strpos;
use function substr;
use function substr_count;
use function trim;

/**
 * @internal
 */
final readonly class IgnoreAnnotation
{
    private const array REASONS = ['EQUIVALENT', 'IRRELEVANT', 'UNTESTABLE', 'TIMEOUT', 'ERROR'];

    private const string PATTERN = '/@infection-ignore(-all|(?=[ \t\r\n]|\*\/|$))[ \t]*([^\r\n]*?)(?=\*\/|[\r\n]|$)/';

    /**
     * @param list<string>|null $mutators Null means all mutators.
     */
    public function __construct(
        public ?array $mutators,
        public int $line,
        public ?string $reasonCode,
        public ?string $explanation,
    ) {
    }

    public function appliesTo(string $mutator): bool
    {
        return $this->mutators === null || in_array($mutator, $this->mutators, true);
    }

    /**
     * @return Generator<int, self>
     */
    public static function inComment(Comment $comment, string $file, MutationGenerationDiagnosticLogger $logger): Generator
    {
        $text = $comment->getText();
        $matches = [];
        preg_match_all(self::PATTERN, $text, $matches, PREG_OFFSET_CAPTURE | PREG_SET_ORDER);

        /** @var list<array{array{string, non-negative-int}, array{string, non-negative-int}, array{string, non-negative-int}}> $matches */
        foreach ($matches as [[, $offset], [$suffix], [$content]]) {
            $line = $comment->getStartLine() + substr_count($text, "\n", 0, $offset);
            $all = $suffix === '-all';
            $body = trim($content);
            [$mutators, $metadata] = $all ? [null, $body] : self::splitMutators($body);
            [$reason, $explanation] = self::parseReason($metadata, $file, $line, $logger);

            yield new self(
                $mutators,
                $line,
                $reason,
                self::parseExplanation($explanation, $all, $file, $line, $logger),
            );
        }
    }

    /**
     * @return array{list<string>, string}
     */
    private static function splitMutators(string $body): array
    {
        $end = strcspn($body, '[(');
        $names = take(explode(',', substr($body, 0, $end)))
            ->cast(trim(...))
            ->filter(static fn (string $name): bool => $name !== '')
            ->toList()
        ;

        return [$names, substr($body, $end)];
    }

    /**
     * @return array{?string, string}
     */
    private static function parseReason(string $body, string $file, int $line, MutationGenerationDiagnosticLogger $logger): array
    {
        if (!str_starts_with($body, '[')) {
            return [null, $body];
        }

        $end = strpos($body, ']');

        if ($end === false) {
            $logger->warning(sprintf('Malformed ignore reason at %s:%d.', $file, $line));

            return [null, ''];
        }

        $code = substr($body, 1, $end - 1);
        $explanation = trim(substr($body, $end + 1));

        if (!in_array($code, self::REASONS, true)) {
            $logger->warning(sprintf('Unknown ignore reason "%s" at %s:%d.', $code, $file, $line));

            return [null, $explanation];
        }

        return [$code, $explanation];
    }

    private static function parseExplanation(
        string $text,
        bool $all,
        string $file,
        int $line,
        MutationGenerationDiagnosticLogger $logger,
    ): ?string {
        if ($text === '') {
            return null;
        }

        if (str_starts_with($text, '(') && str_ends_with($text, ')')) {
            return trim(substr($text, 1, -1));
        }

        if ($all && !str_starts_with($text, '(')) {
            return $text;
        }

        $logger->warning(sprintf('Malformed ignore explanation at %s:%d.', $file, $line));

        return null;
    }
}
