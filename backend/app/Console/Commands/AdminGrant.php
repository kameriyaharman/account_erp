<?php

namespace App\Console\Commands;

use App\Models\User;
use Illuminate\Console\Command;

class AdminGrant extends Command
{
    protected $signature = 'admin:grant {email} {--revoke}';

    protected $description = 'Make a login the master admin (or take it back with --revoke)';

    public function handle(): int
    {
        $user = User::where('email', $this->argument('email'))->first();
        if (! $user) {
            $this->error('No login with that email.');

            return self::FAILURE;
        }
        $user->forceFill(['is_super_admin' => ! $this->option('revoke')])->save();
        $this->info($this->option('revoke') ? 'Master admin removed.' : 'Now master admin.');

        return self::SUCCESS;
    }
}
