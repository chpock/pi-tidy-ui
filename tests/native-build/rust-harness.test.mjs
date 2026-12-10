import '../../scripts/test/native-build/native-guard.mjs';
import {test} from 'node:test';
import {readNativeInputs} from '../../scripts/test/native-build/prepare-native.mjs';
import {checkCargoAncestry} from '../../scripts/test/native-build/native-harness.mjs';

test('real pinned Cargo cannot inherit the checkout ancestor rustc wrapper',()=>{
  checkCargoAncestry(readNativeInputs(process.env.TIDY_NATIVE_TEST_INPUTS));
});
