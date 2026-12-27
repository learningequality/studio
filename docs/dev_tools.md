# Local development tools

## Running tests

With Studio's services running, you may run tests with the following commands:

```bash
# backend
make test
# frontend
pnpm run test
```

View [more testing tips](./running_tests.md)

## Linting

Front-end linting is run using:

```bash
pnpm run lint-frontend
```

Some linting errors can be fixed automatically by running:

```bash
pnpm run lint-frontend:format
```

Make sure you've run `prek install` as described in [Build your python virtual environment](./local_dev_host.md#build-your-python-virtual-environment). This will ensure that linting is automatically run on staged changes before every commit.

To run all checks the way CI does:

```bash
prek run --all-files
```
