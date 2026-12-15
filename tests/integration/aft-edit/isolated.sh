#!/bin/bash
exec /bin/bash "$(/usr/bin/dirname "$0")/../aft-isolated.sh" edit "$@"
