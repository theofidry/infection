<?php

declare(strict_types=1);

namespace With_Ignored;

final class Flags
{
    /**
     * @infection-ignore-all Legacy text
     */
    public static function covered(): bool
    {
        // @infection-ignore FalseValue [EQUIVALENT] (A, B.)
        return false;
    }

    // @infection-ignore TrueValue
    public static function uncovered(): bool
    {
        return true;
    }

    public static function enabled(): bool
    {
        return true;
    }
}
